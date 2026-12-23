import { describe, expect, it, vi } from 'vitest';
import { startupChecks, type BootContext } from '../src/boot.js';
import { ConfigError, monetaConfigSchema } from '../src/config/index.js';
import {
  ServerNameMismatchError,
  serverNameLockCheck,
} from '../src/server-name-lock/server-name-lock.js';
import { serverName, UnavailableError, type Storage } from '../src/storage/index.js';
import { createMemoryStorage } from '../src/storage/memory/index.js';

const context = (server_name: string, storage: Storage): BootContext => ({
  config: monetaConfigSchema.parse({ storage: { driver: 'memory' }, server: { server_name } }),
  storage,
});
const stored = (storage: Storage) => storage.serverMeta.getServerName();

describe('ServerNameMismatchError', () => {
  it('names both values and the way out', () => {
    const error = new ServerNameMismatchError(serverName('new.example'), serverName('old.example'));
    expect(error).toBeInstanceOf(ConfigError);
    expect(error.name).toBe('ServerNameMismatchError');
    expect(error.issues).toEqual([{ key: 'server.server_name', reason: expect.any(String) }]);
    expect(error.message).toContain(
      'is "new.example" but this database belongs to "old.example"; ' +
        'keep "old.example" and change server.public_base_url instead',
    );
  });
});

describe('serverNameLockCheck', () => {
  it('is a startup check', () => {
    expect(startupChecks).toContain(serverNameLockCheck);
  });

  it('stores the first name, accepts it again and refuses another', async () => {
    const { storage } = createMemoryStorage();
    await serverNameLockCheck(context('Example.com:443', storage));
    expect(await stored(storage)).toBe('example.com');
    await serverNameLockCheck(context('example.com', storage));
    for (const other of ['other.example', 'example.com:8448']) {
      await expect(serverNameLockCheck(context(other, storage))).rejects.toBeInstanceOf(
        ServerNameMismatchError,
      );
    }
    expect(await stored(storage)).toBe('example.com');
  });

  it('lets exactly one of two concurrent names win', async () => {
    const { storage } = createMemoryStorage();
    const results = await Promise.allSettled(
      ['a.example', 'b.example'].map((name) => serverNameLockCheck(context(name, storage))),
    );
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('never stores a name that clients reject', async () => {
    const { storage } = createMemoryStorage();
    const ctx = context('example.com', storage);
    ctx.config.server.server_name = 'Not A Name';
    const error = await serverNameLockCheck(ctx).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as Error).message).toContain('server.server_name: not a usable server name');
    expect((error as Error).message).not.toContain('Not A Name');
    expect(await stored(storage)).toBeUndefined();
  });

  it('propagates a storage outage', async () => {
    const { storage } = createMemoryStorage();
    const outage = new UnavailableError();
    vi.spyOn(storage.serverMeta, 'putServerNameIfAbsent').mockRejectedValue(outage);
    await expect(serverNameLockCheck(context('example.com', storage))).rejects.toBe(outage);
  });
});
