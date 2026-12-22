import { Inject, Injectable, Module } from '@nestjs/common';
import { expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import { createApp } from '../../src/app.js';
import { storageSchema } from '../../src/config/sections/storage.js';
import {
  AlreadyExistsError,
  ConflictError,
  createStorage,
  createStorageRegistry,
  deviceId,
  emailHash,
  NotFoundError,
  serverName,
  spaceId,
  STORAGE,
  StorageError,
  StorageModule,
  UnavailableError,
  userId,
  username,
  type Storage,
} from '../../src/storage/index.js';
import { createMemoryStorage } from '../../src/storage/memory/index.js';
import { defineConformance } from './conformance/harness.js';

defineConformance('memory storage', createMemoryStorage);

const uuid = '00000000-0000-7000-8000-00000000000a';
const alice = userId('u_' + 'a'.repeat(26));
const config = storageSchema.parse({ driver: 'memory' });
const options = { roles: ['all'], mayMigrate: false };

it.each([
  [spaceId, uuid, [uuid.toUpperCase(), uuid.replace('-7000-', '-4000-')]],
  [deviceId, uuid, [uuid.toUpperCase(), uuid.replace('-8000-', '-7000-')]],
  [userId, alice, ['u_aaa', 'u_' + 'a'.repeat(25) + 'b', alice.toUpperCase()]],
  [
    serverName,
    'xn--bcher-kva.example:8443',
    ['B.example', 'a.example:443', 'a.example:0444', 'a..example', 'https://a.example'],
  ],
  [username, 'my.name-1', ['MY.NAME-1', 'admin', '@alice', 'ａｌｉｃｅ']],
  [emailHash, 'A'.repeat(43), ['A'.repeat(42), 'A'.repeat(42) + 'B', 'A'.repeat(43) + '=']],
] as const)('validates canonical storage keys with %p', (construct, valid, invalid) => {
  expect(construct(valid)).toBe(valid);
  for (const value of [...invalid, null, valid + '\n']) {
    expect(() => construct(value)).toThrow(ZodError);
  }
});

it.each([
  [new StorageError('not_found', 'missing'), 'not_found', 'missing'],
  [new AlreadyExistsError(), 'already_exists', 'already_exists'],
  [new ConflictError(), 'conflict', 'conflict'],
  [new NotFoundError(), 'not_found', 'not_found'],
  [new UnavailableError(), 'unavailable', 'unavailable'],
] as const)('exposes the typed storage failure %p', (error, kind, message) => {
  expect(error).toBeInstanceOf(StorageError);
  expect(error).toMatchObject({ name: error.constructor.name, kind, message });
});

it('isolates instance state across all ports and snapshots outbox payloads', async () => {
  const first = createMemoryStorage();
  const second = createMemoryStorage();
  const partition = { kind: 'space', key: spaceId(uuid) } as const;
  const name = username('alice');
  const event = { kind: 'index', payload: { revision: 1 } };
  await first.storage.serverMeta.putServerNameIfAbsent(serverName('a.example.com'));
  await first.storage.lookups.insertIfAbsent('username', name, alice);
  const id = await first.outboxWriter.append(partition, event);
  event.payload.revision = 2;
  expect(await second.storage.serverMeta.getServerName()).toBeUndefined();
  expect(await second.storage.lookups.get('username', name)).toBeUndefined();
  expect(await second.storage.outbox.claim(partition, 1, 1000)).toEqual([]);
  expect(await first.storage.outbox.claim(partition, 1, 1000)).toEqual([
    { id, kind: 'index', payload: { revision: 1 } },
  ]);
  await expect(first.storage.outbox.claim(partition, -1, 1000)).rejects.toBeInstanceOf(
    ConflictError,
  );
  await expect(first.storage.outbox.claim(partition, 1, 0)).rejects.toBeInstanceOf(ConflictError);
  await expect(first.storage.lookups.delete('username', name, alice, NaN)).rejects.toBeInstanceOf(
    ConflictError,
  );
  await first.close();
  await second.close();
});

it('registers independent factories, awaits startup and forwards config and options', async () => {
  const registry = createStorageRegistry();
  for (const driver of storageSchema.unwrap().shape.driver.unwrap().options) {
    await expect(registry.create({ ...config, driver }, options)).rejects.toMatchObject({
      kind: 'unavailable',
      message: 'storage adapter not registered',
    });
  }
  const handle = createMemoryStorage();
  const factory = vi
    .fn()
    .mockResolvedValueOnce(handle)
    .mockRejectedValueOnce(new UnavailableError());
  registry.register('memory', factory);
  expect(() => {
    registry.register('memory', factory);
  }).toThrow(AlreadyExistsError);
  expect(await registry.create(config, options)).toBe(handle);
  expect(factory.mock.calls[0]?.[0]).toBe(config);
  expect(factory.mock.calls[0]?.[1]).toBe(options);
  await expect(registry.create(config, options)).rejects.toBeInstanceOf(UnavailableError);
  await handle.close();
});

@Injectable()
class Probe {
  constructor(@Inject(STORAGE) readonly storage: Storage) {}
}

@Module({ providers: [Probe] })
class ProbeModule {}

it('creates default memory storage and makes the instance available globally for injection', async ({
  onTestFinished,
}) => {
  const handle = await createStorage(config, options);
  onTestFinished(() => handle.close());
  const app = await createApp({ modules: [StorageModule.forRoot(handle.storage), ProbeModule] });
  onTestFinished(() => app.close());
  expect(app.get(Probe).storage).toBe(handle.storage);
});

it('requires forRoot to resolve STORAGE', async () => {
  await expect(createApp({ modules: [ProbeModule] })).rejects.toThrow('STORAGE');
});
