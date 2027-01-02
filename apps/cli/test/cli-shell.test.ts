import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runCli, Script, Warning, type CliIo, type SessionFactory } from '../src/dispatch.js';

const SECRET = 'hunter2-correct-horse';
const SPACE = '01890000-0000-7000-8000-000000000001';
const W3 = { id: 'W3', spaceId: SPACE, count: 1, reason: 'bad_signature' };

const script = (...commands: [string, string, object?][]) =>
  JSON.stringify({
    commands: commands.map(([actor, command, args]) => ({ actor, command, args })),
  });

async function run(input: string, factory?: SessionFactory, argv: string[] = []) {
  const lines: unknown[] = [];
  const io: CliIo = {
    argv,
    stdin: (async function* () {
      yield input;
    })(),
    write: (line) => lines.push(JSON.parse(line)),
    sessionFactory: factory,
  };
  return { code: await runCli(io), lines, text: JSON.stringify(lines) };
}

const echo = {
  args: z.strictObject({ n: z.int() }),
  result: z.strictObject({ n: z.int() }),
  run: (args: unknown) => Promise.resolve(args),
};
const boom = { ...echo, run: () => Promise.reject(new Error(SECRET)) };
const leaky = { ...echo, run: () => Promise.resolve({ n: 1, password: SECRET }) };
const factory: SessionFactory = async ({ warn }) => {
  const warned = { ...echo, run: (a: unknown) => (warn(W3), Promise.resolve(a)) };
  return { commands: { echo, boom, leaky, warn: warned } };
};

describe('schemas', () => {
  it('rejects unknown keys, bad names and any warning content', () => {
    expect(Script.parse(JSON.parse(script(['a', 'x']))).commands[0]?.args).toEqual({});
    for (const bad of [{ commands: [] }, JSON.parse(script(['A', 'x'])) as unknown, { k: 1 }])
      expect(Script.safeParse(bad).success).toBe(false);
    expect(Warning.parse(W3)).toEqual(W3);
    expect(Warning.parse({ id: 'W24' })).toEqual({ id: 'W24' });
    const derived = { id: 'W8', deviceId: '01890000-0000-8000-8000-000000000001' };
    expect(Warning.parse(derived)).toEqual(derived);
    for (const bad of [{ id: 'W25' }, { ...W3, reason: 'Free text' }, { ...W3, note: 'x' }])
      expect(Warning.safeParse(bad).success).toBe(false);
  });

  it('accepts at most 1000 commands', () => {
    const commands = (length: number) => ({
      commands: Array.from({ length }, () => ({ actor: 'a', command: 'x' })),
    });
    expect(Script.safeParse(commands(1000)).success).toBe(true);
    expect(Script.safeParse(commands(1001)).success).toBe(false);
  });
});

describe('runCli', () => {
  it('gives each actor one session with its own software key store', async () => {
    const seen: unknown[] = [];
    const times: number[] = [];
    let closed = 0;
    const spy: SessionFactory = async (context) => {
      seen.push(context);
      times.push(context.now(), context.now());
      return { ...(await factory(context)), close: async () => void closed++ };
    };
    const out = await run(
      script(['a', 'echo', { n: 1 }], ['b', 'warn', { n: 2 }], ['a', 'echo', { n: 3 }]),
      spy,
      ['--test-mode'],
    );
    expect(out.code).toBe(0);
    expect(closed).toBe(2);
    expect(times).toEqual([0, 1, 2, 3].map((i) => 1_700_000_000_000 + i));
    const [a, b] = seen as { keyStore: unknown; testMode: boolean; securityLevel: string }[];
    expect(seen).toHaveLength(2);
    expect(a?.keyStore).not.toBe(b?.keyStore);
    expect([a?.testMode, a?.securityLevel]).toEqual([true, 'software']);
    expect(out.lines).toContainEqual({ type: 'actor', actor: 'b', securityLevel: 'software' });
    expect(out.lines).toContainEqual({ type: 'warning', actor: 'b', ...W3 });
    expect(out.lines.at(-1)).toMatchObject({ type: 'result', index: 2, result: { n: 3 } });
  });

  it('uses the wall clock outside test mode', async () => {
    const times: number[] = [];
    const before = Date.now();
    await run(script(['a', 'echo', { n: 1 }]), async (context) => {
      times.push(context.now());
      return factory(context);
    });
    expect(times[0]).toBeGreaterThanOrEqual(before);
    expect(times[0]).toBeLessThanOrEqual(Date.now());
  });

  it.each([
    ['invalid_json', `{"${SECRET}`],
    ['invalid_input', JSON.stringify({ password: SECRET })],
    ['input_too_large', ' '.repeat(1024 * 1024 + 1)],
    ['invalid_args', script(['a', 'echo', { n: SECRET }])],
    ['unknown_command', script(['a', 'constructor'])],
    ['command_failed', script(['a', 'boom', { n: 1 }])],
    ['invalid_result', script(['a', 'leaky', { n: 1 }])],
  ])('fails with %s and never quotes the input', async (code, input) => {
    const out = await run(input, factory);
    expect(out.code).toBe(1);
    expect(out.lines.at(-1)).toMatchObject({ type: 'error', code });
    expect(out.text).not.toContain(SECRET);
  });

  it('refuses arguments and a missing or failing session binding', async () => {
    const input = script(['a', 'echo', { n: 1 }]);
    const argv = await run(input, factory, [`--password=${SECRET}`]);
    expect(argv.lines).toEqual([{ type: 'error', code: 'bad_arguments' }]);
    expect((await run(input)).lines).toEqual([{ type: 'error', code: 'no_session' }]);
    const broken = await run(input, () => Promise.reject(new Error(SECRET)));
    expect(broken.lines.at(-1)).toMatchObject({ code: 'session_failed' });
    expect([argv.code, broken.code]).toEqual([1, 1]);
    expect(broken.text).not.toContain(SECRET);
  });

  it('stops at the first failure and reports a failing close', async () => {
    const out = await run(script(['a', 'boom', { n: 1 }], ['a', 'echo', { n: 2 }]), async (c) => ({
      ...(await factory(c)),
      close: () => Promise.reject(new Error(SECRET)),
    }));
    expect(out.lines.slice(1)).toEqual([
      { type: 'error', code: 'command_failed', index: 0, actor: 'a', command: 'boom' },
      { type: 'error', code: 'close_failed', actor: 'a' },
    ]);
    expect(out.text).not.toContain(SECRET);
  });

  it('reports an unforeseen error as internal without quoting it', async () => {
    const lines: string[] = [];
    const code = await runCli({
      argv: [],
      stdin: {
        [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error(SECRET)) }),
      },
      write: (line) => lines.push(line),
    });
    expect([code, lines]).toEqual([1, ['{"type":"error","code":"internal"}\n']]);
  });

  it('runs no command after the factory raised a malformed warning', async () => {
    let ran = 0;
    const out = await run(script(['a', 'echo', { n: 1 }]), async ({ warn }) => {
      warn({ id: 'W3', reason: SECRET });
      return { commands: { echo: { ...echo, run: async () => ({ n: ++ran }) } } };
    });
    expect([out.code, ran]).toEqual([1, 0]);
    expect(out.lines.slice(1)).toMatchObject([{ type: 'actor' }]);
    expect(out.lines[0]).toMatchObject({ code: 'invalid_warning' });
    expect(out.text).not.toContain(SECRET);
  });

  it('fails on a malformed warning without printing its content', async () => {
    const out = await run(script(['a', 'warn', { n: 1 }]), async ({ warn }) => {
      const bad = (a: unknown) => (warn({ id: 'W3', reason: SECRET }), Promise.resolve(a));
      return { commands: { warn: { ...echo, run: bad } } };
    });
    expect([out.code, out.lines.slice(1)]).toMatchObject([1, [{ code: 'invalid_warning' }]]);
    expect(out.text).not.toContain(SECRET);
  });
});

describe('built CLI subprocess', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const out = mkdtempSync(join(tmpdir(), 'moneta-cli-'));
  const zod = createRequire(join(root, 'package.json')).resolve('zod');

  beforeAll(async () => {
    await build({ root, logLevel: 'silent', build: { outDir: out } });
    writeFileSync(join(out, 'package.json'), '{"type":"module"}');
    writeFileSync(
      join(out, 'harness.js'),
      `import zod from ${JSON.stringify(zod)};
       import { main } from './main.js';
       const n = zod.z.strictObject({ n: zod.z.int() });
       const command = (run) => ({ args: n, result: n, run });
       const secret = () => new Error(${JSON.stringify(SECRET)});
       const later = (a) => new Promise((done) => setTimeout(done, 50, a));
       await main(async ({ warn }) => ({ commands: {
         warn: command(async (a) => (warn(${JSON.stringify(W3)}), a)),
         floating: command((a) => (void Promise.reject(secret()), later(a))),
         timer: command((a) => (setTimeout(() => { throw secret(); }), later(a))),
       } }));`,
    );
  }, 60_000);
  afterAll(() => {
    rmSync(out, { recursive: true, force: true });
  });

  const spawn = (file: string, input: string, flags: string[] = []) => {
    const argv = [...flags, join(out, file)];
    const child = spawnSync(process.execPath, argv, { input, encoding: 'utf8' });
    const lines = child.stdout.split('\n').filter(Boolean);
    return { ...child, lines: lines.map((line) => JSON.parse(line) as unknown) };
  };

  it('prints results and W3 for several actors', () => {
    const child = spawn('harness.js', script(['a', 'warn', { n: 1 }], ['b', 'warn', { n: 2 }]));
    expect([child.status, child.stderr]).toEqual([0, '']);
    expect(child.lines).toContainEqual({ type: 'warning', actor: 'b', ...W3 });
    expect(child.lines).toHaveLength(6);
  });

  it.each([
    ['floating'],
    ['timer'],
    // Without its own handler, this mode would drop the rejection and exit 0.
    ['floating', '--unhandled-rejections=none'],
  ])('hides a %s error outside any awaited call %s', (command, ...flags) => {
    const child = spawn('harness.js', script(['a', command, { n: 1 }]), flags);
    expect([child.status, child.stderr]).toEqual([1, '']);
    expect(child.lines.at(-1)).toEqual({ type: 'error', code: 'internal' });
    expect(child.stdout).not.toContain(SECRET);
  });

  it('runs when the entry is named without its extension', () => {
    const child = spawn('main', script(['a', 'warn', { n: 1 }]));
    expect([child.status, child.stderr]).toEqual([1, '']);
    expect(child.lines).toEqual([{ type: 'error', code: 'no_session' }]);
  });

  it('exits nonzero on invalid input or no binding, without leaking', () => {
    for (const [file, input, code] of [
      ['harness.js', `${SECRET}{`, 'invalid_json'],
      ['main.js', script(['a', 'warn', { n: 1 }]), 'no_session'],
    ] as const) {
      const child = spawn(file, input);
      expect(child.status).toBe(1);
      expect(child.lines).toEqual([{ type: 'error', code }]);
      expect(child.stdout + child.stderr).not.toContain(SECRET);
    }
  });
});
