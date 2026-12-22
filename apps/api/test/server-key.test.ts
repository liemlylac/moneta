import {
  encodeServerKey,
  serverKeyFromSeed,
  serverKeyId,
  verifyServerSignature,
} from '@moneta/crypto';
import { Inject, Injectable, Module } from '@nestjs/common';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { monetaConfigSchema } from '../src/config/index.js';
import { SERVER_KEY, ServerKeyModule } from '../src/server-key/server-key.module.js';
import { loadServerKey, type ServerKeyStore } from '../src/server-key/server-key.js';

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, link: vi.fn(fs.link) };
});

let directory: string;
let path: string;

beforeEach(async () => {
  directory = await fs.mkdtemp(join(tmpdir(), 'moneta-server-key-'));
  path = join(directory, 'nested', 'signing.key');
});

afterEach(async () => {
  vi.mocked(fs.link).mockReset();
  await fs.rm(directory, { recursive: true, force: true });
});

const config = (old_signing_keys = {}) =>
  monetaConfigSchema.parse({
    server: { server_name: 'example.org', signing_key_path: path, old_signing_keys },
    storage: { driver: 'memory' },
  });

it('creates a private seed file and signs with the same key on restart', async () => {
  const first = await loadServerKey(config());
  const second = await loadServerKey(config());
  const seedText = await fs.readFile(path, 'utf8');
  expect(seedText).toMatch(/^[A-Za-z0-9_-]{43}\n$/);
  expect((await fs.stat(path)).mode & 0o777).toBe(0o600);
  expect(first.current).toEqual(second.current);
  const message = new Uint8Array([1, 2]);
  const signature = second.sign(message);
  expect(verifyServerSignature(first.current.publicKey, message, signature)).toBe(true);
  expect(verifyServerSignature(first.current.publicKey, new Uint8Array([3]), signature)).toBe(
    false,
  );
  expect(() => {
    Reflect.apply(second.sign, undefined, ['invalid message']);
  }).toThrow();
});

it.each([
  'not a seed',
  Buffer.alloc(32, 1).toString('base64url'),
  Buffer.alloc(32).toString('base64url').slice(0, -1) + 'B\n',
])('rejects malformed seed files without replacing or disclosing them', async (content) => {
  await fs.mkdir(dirname(path));
  await fs.writeFile(path, content);
  await expect(loadServerKey(config())).rejects.toThrow(path);
  try {
    await loadServerKey(config());
  } catch (error) {
    expect(inspect(error)).not.toContain(content);
  }
  expect(await fs.readFile(path, 'utf8')).toBe(content);
});

it('gives concurrent starters the same key and removes temporary files', async () => {
  const [first, second] = await Promise.all([loadServerKey(config()), loadServerKey(config())]);
  const seed = Buffer.from(await fs.readFile(path, 'utf8'), 'base64url');
  expect(first.current).toEqual(second.current);
  expect(first.current.publicKey).toEqual(serverKeyFromSeed(seed).publicKey);
  expect(await fs.readdir(dirname(path))).toEqual(['signing.key']);
});

it('publishes only a complete seed after a concurrent reader has had a chance to open it', async () => {
  const actual = await vi.importActual<typeof fs>('node:fs/promises');
  let announceTemp!: (path: string) => void;
  let resume!: () => void;
  const ready = new Promise<string>((resolve) => {
    announceTemp = resolve;
  });
  const resumed = new Promise<void>((resolve) => {
    resume = resolve;
  });
  vi.mocked(fs.link).mockImplementationOnce(async (temp, destination) => {
    announceTemp(String(temp));
    await resumed;
    await actual.link(temp, destination);
  });
  const writer = loadServerKey(config());
  try {
    const temp = await Promise.race([
      ready,
      writer.then(() => {
        throw new Error('The writer did not pause before publication');
      }),
    ]);
    expect(dirname(temp)).toBe(dirname(path));
    expect((await fs.stat(temp)).mode & 0o777).toBe(0o600);
    expect(await fs.readFile(temp, 'utf8')).toMatch(/^[A-Za-z0-9_-]{43}\n$/);
    await expect(fs.readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    resume();
    await writer;
  }
  expect(await fs.readFile(path, 'utf8')).toMatch(/^[A-Za-z0-9_-]{43}\n$/);
});

it('propagates an unexpected publication failure and cleans up the temporary file', async () => {
  const failure = Object.assign(new Error('link failed'), { code: 'EIO' });
  vi.mocked(fs.link).mockRejectedValueOnce(failure);
  await expect(loadServerKey(config())).rejects.toBe(failure);
  expect(await fs.readdir(dirname(path))).toEqual([]);
});

const { publicKey } = serverKeyFromSeed(new Uint8Array(32).fill(1));
const retiredId = serverKeyId(publicKey);
const entry = { key: encodeServerKey(publicKey), expired_at: '2026-12-21T11:00:00+01:00' };

it('loads retired public keys and shows only IDs when serialized or inspected', async () => {
  const store = await loadServerKey(config({ [retiredId]: entry }));
  expect(store.retired).toEqual([{ id: retiredId, publicKey, expiredAt: entry.expired_at }]);
  const ids = { current: store.current.id, retired: [retiredId] };
  expect(JSON.stringify(store)).toBe(JSON.stringify(ids));
  expect(inspect(store)).toBe(inspect(ids));
});

it.each([
  [{ wrong: entry }, 'Mismatched retired server key id wrong'],
  [
    { [retiredId]: { ...entry, key: entry.key.replace('ed25519:', 'other:') } },
    'Invalid retired server key',
  ],
  [{ [retiredId]: entry, second: entry }, 'Duplicate server public key for second'],
])('rejects invalid or duplicate retired keys', async (entries, message) => {
  await expect(loadServerKey(config(entries))).rejects.toThrow(message);
});

it('rejects a retired key equal to the current one', async () => {
  await fs.mkdir(dirname(path));
  await fs.writeFile(path, Buffer.alloc(32, 1).toString('base64url') + '\n');
  await expect(loadServerKey(config({ [retiredId]: entry }))).rejects.toThrow(
    `Duplicate server public key for ${retiredId}`,
  );
});

it('rejects a retired key with an invalid expiry', async () => {
  const given = config({ [retiredId]: entry });
  given.server.old_signing_keys[retiredId] = { ...entry, expired_at: 'yesterday' };
  await expect(loadServerKey(given)).rejects.toThrow(
    `Invalid expiry for retired server key ${retiredId}`,
  );
});

@Injectable()
class Probe {
  constructor(@Inject(SERVER_KEY) readonly store: ServerKeyStore) {}
}

@Module({ providers: [Probe] })
class ProbeModule {}

it('injects the store globally by reference', async ({ onTestFinished }) => {
  const store = await loadServerKey(config());
  const app = await createApp({ modules: [ServerKeyModule.forRoot(store), ProbeModule] });
  onTestFinished(() => app.close());
  expect(app.get(Probe).store).toBe(store);
});

it('fails dependency resolution without registering the key store', async () => {
  await expect(createApp({ modules: [ProbeModule] })).rejects.toThrow('SERVER_KEY');
});
