import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { configErrorFromZod, ConfigError, dottedPath } from '../../src/config/errors.js';
import { readConfigFiles } from '../../src/config/load.js';

let dir: string;
let count = 0;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'moneta-load-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function file(text: string): Promise<string> {
  const path = join(dir, `${String((count += 1))}.yaml`);
  await writeFile(path, text);
  return path;
}

async function failure(text: string): Promise<ConfigError> {
  const error: unknown = await readConfigFiles([await file(text)]).then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ConfigError);
  return error as ConfigError;
}

describe('readConfigFiles', () => {
  it('merges mappings key by key and replaces arrays and scalars', async () => {
    const shared = await file(
      'a: { keep: 1, over: 2, list: [1, 2], deep: { x: 1 } }\nb: [1]\nc: { d: 1 }\n',
    );
    const instance = await file('a: { over: 3, list: [], deep: { y: 2 } }\nb: 5\nc: null\n');
    await expect(readConfigFiles([shared, instance])).resolves.toEqual({
      a: { keep: 1, over: 3, list: [], deep: { x: 1, y: 2 } },
      b: 5,
      c: null,
    });
    await expect(readConfigFiles([instance, shared])).resolves.toMatchObject({ b: [1] });
  });

  it.each(['LOG_STREAM', 'LOG_TOKENS'])('prints nothing when %s is set', async (name) => {
    vi.stubEnv(name, '1');
    const writes = [
      vi.spyOn(process.stdout, 'write').mockReturnValue(true),
      vi.spyOn(console, 'log').mockReturnValue(),
      vi.spyOn(console, 'dir').mockReturnValue(),
    ];
    try {
      await expect(readConfigFiles([await file('password: s3cret\n')])).resolves.toEqual({
        password: 's3cret',
      });
      for (const write of writes) expect(write).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  it.each(['smtp: { password: Sup3r,s3cretTail }\n', '? s3cretTail\n'])(
    'refuses a key without a value and does not echo it: %j',
    async (text) => {
      const { message } = await failure(text);
      expect(message).toMatch(/line 1, column \d+: KEY_WITHOUT_VALUE/);
      expect(message).not.toContain('s3cretTail');
    },
  );

  it('treats an empty file as no keys', async () => {
    const paths = [await file('a: 1\n'), await file('# nothing\n'), await file('')];
    await expect(readConfigFiles(paths)).resolves.toEqual({ a: 1 });
    await expect(readConfigFiles([])).resolves.toEqual({});
  });

  it('keeps __proto__ as an ordinary key', async () => {
    const paths = [await file('a: 1\n'), await file('__proto__: { polluted: 1 }\n')];
    const merged = await readConfigFiles(paths);
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(Object.keys(merged)).toEqual(['a', '__proto__']);
  });

  it('reads YAML 1.2: yes/no are strings and << is not a merge, whatever the directive', async () => {
    const text = 'a: yes\nb: off\nc: { <<: { d: 1 } }\ne: true\n';
    const expected = { a: 'yes', b: 'off', c: { '<<': { d: 1 } }, e: true };
    await expect(readConfigFiles([await file(text)])).resolves.toEqual(expected);
    await expect(readConfigFiles([await file(`%YAML 1.1\n---\n${text}`)])).resolves.toEqual(
      expected,
    );
  });

  it('resolves ordinary aliases', async () => {
    await expect(readConfigFiles([await file('a: &x [1]\nb: *x\n')])).resolves.toEqual({
      a: [1],
      b: [1],
    });
  });

  it('reports a syntax error as position and code, never the source', async () => {
    const path = await file('password: hunter2\nbroken: "unterminated\n');
    const error = await readConfigFiles([path]).catch((e: unknown) => e as ConfigError);
    expect(error).toBeInstanceOf(ConfigError);
    const { message, issues, cause } = error as ConfigError;
    expect(issues[0]?.key).toBe(path);
    expect(issues[0]?.reason).toMatch(/^line \d+, column \d+: [A-Z_]+$/);
    expect(message).not.toContain('hunter2');
    expect(message).not.toContain('unterminated');
    expect(cause).toBeUndefined();
  });

  it('points at the failing line after a password', async () => {
    const error = await failure('password: hunter2\n\tbad: 1\n');
    expect(error.issues[0]?.reason).toMatch(/^line 2, column /);
    expect(error.message).not.toContain('hunter2');
  });

  it.each([
    ['duplicate key', 'a: 1\na: hunter2\n', 'DUPLICATE_KEY'],
    ['non-string key', '? [hunter2]\n: 1\n', 'NON_STRING_KEY'],
    ['second document', 'a: 1\n---\nb: hunter2\n', 'MULTIPLE_DOCS'],
    ['custom tag', 'a: !hunter2 x\n', 'TAG_RESOLVE_FAILED'],
    ['unquoted secret starting with !', 'password: !hunter2\n', 'TAG_RESOLVE_FAILED'],
    ['non-core tag', 'a: !!binary aHVudGVyMg==\n', 'TAG_RESOLVE_FAILED'],
    ['unquoted secret starting with *', 'password: *hunter2\n', 'UNRESOLVED_ALIAS'],
    ['recursive alias', 'a: &x { b: [*x] }\n', 'RECURSIVE_ALIAS'],
  ])('rejects a %s without echoing it', async (_, text, code) => {
    const spy = vi.spyOn(process, 'emitWarning');
    const error = await failure(text);
    expect(error.message).toContain(code);
    expect(error.message).not.toContain('hunter2');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('stops an alias expansion bomb', async () => {
    const levels = ['a0: &a0 [x, x, x, x, x, x, x, x, x, x]'];
    for (let i = 1; i < 6; i += 1) {
      const refs = Array.from({ length: 10 }, () => `*a${String(i - 1)}`).join(', ');
      levels.push(`a${String(i)}: &a${String(i)} [${refs}]`);
    }
    const error = await failure(levels.join('\n'));
    expect(error.issues[0]?.reason).toBe('cannot parse YAML (ReferenceError)');
  });

  it.each(['- hunter2\n', 'password:hunter2\n'])(
    'rejects a non-mapping top level',
    async (text) => {
      const error = await failure(text);
      expect(error.message).toContain('the top level must be a mapping');
      expect(error.message).not.toContain('hunter2');
    },
  );

  it('names a file it cannot read', async () => {
    const missing = join(dir, 'absent.yaml');
    await expect(readConfigFiles([missing])).rejects.toThrow(
      `${missing}: cannot read config file (ENOENT)`,
    );
    await expect(readConfigFiles([dir])).rejects.toThrow('EISDIR');
  });
});

describe('ConfigError', () => {
  it('lists every issue', () => {
    const error = new ConfigError([
      { key: 'a.b', reason: 'bad' },
      { key: 'c', reason: 'worse' },
    ]);
    expect(error.name).toBe('ConfigError');
    expect(error.message).toBe('Invalid configuration:\n  a.b: bad\n  c: worse');
    expect(error.issues).toHaveLength(2);
  });

  it('dottedPath joins segments and hides text that is not a key', () => {
    expect(dottedPath(['a', 0, 'b_c'])).toBe('a.0.b_c');
    expect(dottedPath([])).toBe('(root)');
    expect(dottedPath(['a', 'password:hunter2'])).toBe('a.<malformed key>');
  });

  it('builds from Zod issues without any received value', () => {
    const schema = z
      .object({ mode: z.enum(['a', 'b']), n: z.number(), inner: z.object({}).strict() })
      .strict();
    const result = schema.safeParse({ mode: 'hunter2', n: 'hunter3', inner: { x: 1 }, extra: 1 });
    expect(result.success).toBe(false);
    if (result.success) return;
    const error = configErrorFromZod(result.error);
    expect(error.issues).toEqual([
      { key: 'mode', reason: 'expected one of: a, b' },
      { key: 'n', reason: 'Invalid input: expected number, received string' },
      { key: 'inner.x', reason: 'unknown key' },
      { key: 'extra', reason: 'unknown key' },
    ]);
  });
});
