import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigError } from '../../src/config/errors.js';
import { resolveSecretPaths } from '../../src/config/secrets.js';

let dir: string;
let secret: string;
let other: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'moneta-secrets-'));
  secret = join(dir, 'secret');
  other = join(dir, 'other');
  await writeFile(secret, 'hunter2\n');
  await writeFile(other, ' two\n\r\n');
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('resolveSecretPaths', () => {
  it('puts the file content under the base key and leaves the input alone', async () => {
    const raw = { db: { password_path: secret, user: 'u' } };
    await expect(resolveSecretPaths(raw, ['db.password'])).resolves.toEqual({
      db: { password: 'hunter2', user: 'u' },
    });
    expect(raw).toEqual({ db: { password_path: secret, user: 'u' } });
  });

  it('trims exactly one trailing newline', async () => {
    await expect(resolveSecretPaths({ k_path: other }, ['k'])).resolves.toEqual({ k: ' two\n' });
  });

  it('walks [] and * segments', async () => {
    const raw = {
      list: [{ s_path: secret }, { s: 'inline' }, 'junk'],
      map: { a: { p_path: secret }, b: {} },
    };
    await expect(resolveSecretPaths(raw, ['list[].s', 'map.*.p'])).resolves.toEqual({
      list: [{ s: 'hunter2' }, { s: 'inline' }, 'junk'],
      map: { a: { p: 'hunter2' }, b: {} },
    });
  });

  it('ignores absent sections, wrong shapes and undeclared _path keys', async () => {
    const raw = {
      list: 'x',
      db: null,
      server: { signing_key_path: '/nowhere', opaque_server_setup_path: '/nowhere' },
    };
    await expect(
      resolveSecretPaths(raw, ['list[].s', 'db.password', 'gone.a', 'constructor.name']),
    ).resolves.toEqual(raw);
  });

  it('treats null as unset on either side', async () => {
    await expect(resolveSecretPaths({ p: null, p_path: secret }, ['p'])).resolves.toEqual({
      p: 'hunter2',
    });
    await expect(resolveSecretPaths({ p: 'x', p_path: null }, ['p'])).resolves.toEqual({ p: 'x' });
  });

  it('refuses inline and _path together, naming the key and no value', async () => {
    const raw = { db: { password: 'inline-secret', password_path: secret } };
    const error = await resolveSecretPaths(raw, ['db.password']).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConfigError);
    const { message } = error as ConfigError;
    expect(message).toContain('db.password: set either password or password_path, not both');
    expect(message).not.toMatch(/inline-secret|hunter2/);
  });

  it('names an unreadable file by key, without echoing the configured text', async () => {
    const raw = { list: [{ password_path: join(dir, 'hunter2-missing') }], a_path: dir };
    const error = await resolveSecretPaths(raw, ['list[].password', 'a']).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).issues).toEqual([
      { key: 'list.0.password_path', reason: 'cannot read the file (ENOENT)' },
      { key: 'a_path', reason: 'cannot read the file (EISDIR)' },
    ]);
    expect((error as ConfigError).message).not.toContain('hunter2');
  });

  it.each([5, '', ['x']])('refuses a path of %j', async (value) => {
    await expect(resolveSecretPaths({ p_path: value }, ['p'])).rejects.toThrow(
      'p_path: expected a file path',
    );
  });

  it('reports a path the file system refuses to open by its code', async () => {
    await expect(resolveSecretPaths({ p_path: 'a\0b' }, ['p'])).rejects.toThrow(
      'p_path: cannot read the file (ERR_INVALID_ARG_VALUE)',
    );
  });
});
