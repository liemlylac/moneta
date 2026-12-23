import { resetLogSink, setLogSink } from '@moneta/observability';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createServer, Server, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { boot } from '../src/boot.js';
import { ServerNameMismatchError } from '../src/server-name-lock/server-name-lock.js';
import {
  createStorage,
  createStorageRegistry,
  STORAGE,
  UnavailableError,
  type StorageHandle,
} from '../src/storage/index.js';
import { createMemoryStorage } from '../src/storage/memory/index.js';
import { fixture, prepare } from './config/fixtures/files.js';

vi.mock('../src/storage/index.js', async (load) => {
  const actual = await load<typeof import('../src/storage/index.js')>();
  return { ...actual, createStorage: vi.fn(actual.createStorage) };
});

beforeEach(() => {
  setLogSink(() => {});
});
afterEach(() => {
  resetLogSink();
  vi.mocked(createStorage).mockClear();
  vi.restoreAllMocks();
});

// Every boot gets the same data, as instances that share one database do.
function sharedDatabase(closing: () => Promise<void> = async () => {}) {
  const { storage } = createMemoryStorage();
  const close = vi.fn(closing);
  const registry = createStorageRegistry();
  for (const driver of ['memory', 'postgres'] as const) {
    registry.register(driver, () => ({ storage, close }) satisfies StorageHandle);
  }
  vi.mocked(createStorage).mockImplementation((config, options) =>
    registry.create(config, options),
  );
  return { storage, close };
}

async function setup(overlay: { server?: object; instance?: object; storage?: object } = {}) {
  const { dir, paths } = await prepare([fixture('minimal.yaml')], onTestFinished);
  const probe = createServer().listen(0);
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  await once(probe.close(), 'close');
  const file = join(dir, 'instance.yaml');
  const yaml = {
    storage: overlay.storage ?? { driver: 'memory' },
    server: { signing_key_path: join(dir, 'signing.key'), ...overlay.server },
    instance: { listen: { port, bind: ['127.0.0.1'] }, ...overlay.instance },
  };
  await writeFile(file, JSON.stringify(yaml));
  return { port, argv: [...paths, file].flatMap((path) => ['--config', path]) };
}

const health = (port: number) => fetch(`http://127.0.0.1:${String(port)}/_moneta/health`);
const named = (server_name: string) => setup({ server: { server_name } });
const failure = (argv: string[]) => boot(argv).catch((error: unknown) => error);

it('provides the memory storage to the app and closes it after the server', async () => {
  const { port, argv } = await setup();
  const server = await boot(argv);
  const handle = (await vi.mocked(createStorage).mock.results[0]?.value) as StorageHandle;
  expect(server.app.get<unknown>(STORAGE)).toBe(handle.storage);
  expect(await handle.storage.serverMeta.getServerName()).toBe('example.com');
  const close = vi.spyOn(handle, 'close').mockImplementation(async () => {
    await expect(health(port)).rejects.toThrow();
  });
  await server.close();
  expect(close).toHaveBeenCalledOnce();
});

it.each([
  [['all'], true],
  [['generic'], true],
  [['sync', 'generic'], true],
  [['sync'], false],
])('creates the storage for roles %j with mayMigrate %s', async (roles, mayMigrate) => {
  sharedDatabase();
  const storage = { driver: 'postgres' };
  const { argv } = await setup({ instance: { roles }, storage });
  const server = await boot(argv);
  await server.close();
  expect(createStorage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(storage), {
    roles,
    mayMigrate,
  });
});

it('keeps the first name and refuses another before listening', async () => {
  const { close } = sharedDatabase();
  for (let start = 0; start < 2; start += 1) {
    await (await boot((await named('a.example')).argv)).close();
  }
  const { port, argv } = await named('b.example');
  const listen = vi.spyOn(Server.prototype, 'listen');
  expect(await failure(argv)).toBeInstanceOf(ServerNameMismatchError);
  expect(listen).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(3);
  await expect(health(port)).rejects.toThrow();
});

it('boots exactly one of two instances that start at once with different names', async () => {
  const { close } = sharedDatabase();
  const configs = [await named('a.example'), await named('b.example')];
  const results = await Promise.allSettled(configs.map(({ argv }) => boot(argv)));
  const booted = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  const errors = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason as unknown] : [],
  );
  expect(booted).toHaveLength(1);
  expect(errors).toEqual([expect.any(ServerNameMismatchError)]);
  expect(close).toHaveBeenCalledOnce();
  await booted[0]?.close();
});

it('propagates an outage of the storage factory and of the lock, without listening', async () => {
  const { argv } = await setup();
  const outage = new UnavailableError();
  const listen = vi.spyOn(Server.prototype, 'listen');
  vi.mocked(createStorage).mockRejectedValueOnce(outage);
  expect(await failure(argv)).toBe(outage);
  const { storage, close } = sharedDatabase();
  vi.spyOn(storage.serverMeta, 'putServerNameIfAbsent').mockRejectedValue(outage);
  expect(await failure(argv)).toBe(outage);
  expect(close).toHaveBeenCalledOnce();
  expect(listen).not.toHaveBeenCalled();
});

it.each(['app creation', 'listen'])('closes the storage when %s fails', async (step) => {
  const { close } = sharedDatabase();
  const extra = step === 'listen' ? {} : { server: { discovery_extra: { serverKey: 'x' } } };
  const { port, argv } = await setup(extra);
  const taken = createServer();
  if (step === 'listen') await once(taken.listen(port, '127.0.0.1'), 'listening');
  onTestFinished(() => void taken.close());
  expect(await failure(argv)).toBeInstanceOf(Error);
  expect(close).toHaveBeenCalledOnce();
});

it('reports the boot failure, not the failure to close after it, and logs both safely', async () => {
  const { storage, close } = sharedDatabase(() => Promise.reject(new Error('PLANTED-CLOSE')));
  const outage = new UnavailableError('PLANTED-OUTAGE');
  vi.spyOn(storage.serverMeta, 'putServerNameIfAbsent').mockRejectedValue(outage);
  const lines: unknown[] = [];
  const { argv } = await setup();
  // boot installs its own sink, so capture what that one writes.
  const write = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation((line) => lines.push(line) > 0);
  expect(await failure(argv)).toBe(outage);
  write.mockRestore();
  expect(close).toHaveBeenCalledOnce();
  expect(lines.join('')).toContain('storage.unavailable Error unknown');
  expect(lines.join('')).not.toContain('PLANTED');
});
