import { IDBFactory, IDBObjectStore, IDBOpenDBRequest } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  openIdbStore,
  ExtractableKeyError,
  KeyStoreUnavailableError,
  type KeyValueStore,
} from '@moneta/keystore-web';
import { createMemoryStore } from '@moneta/keystore-web/testing';

beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal('indexedDB', new IDBFactory());
});

const options = { dbName: 'device', storeName: 'custom' };
const aes = { name: 'AES-GCM', length: 256 };

describe.each(['memory', 'indexedDB'])('%s', (backend) => {
  const open = async (): Promise<KeyValueStore & { close?: () => void }> =>
    backend === 'memory' ? createMemoryStore() : openIdbStore(options);
  const reopen = async (store: Awaited<ReturnType<typeof open>>) => {
    store.close?.();
    return store.close ? open() : store;
  };

  it('copies bytes on write and read, replaces, deletes and clears', async () => {
    const store = await open();
    const bytes = Uint8Array.of(7);
    await store.put('a', bytes);
    bytes.fill(9);
    const copy = await store.get<Uint8Array>('a');
    expect(copy).toEqual(Uint8Array.of(7));
    copy?.fill(1);
    expect(await store.get('a')).toEqual(Uint8Array.of(7));
    await store.put('a', bytes);
    expect(await store.get('a')).toEqual(bytes);
    await store.put('b', bytes);
    await store.delete('a');
    expect(await store.get('a')).toBeUndefined();
    expect(await store.get('b')).toEqual(bytes);
    await store.clear();
    expect(await store.get('b')).toBeUndefined();
  });

  it('keeps a usable non-extractable key through cloning and reopen', async () => {
    let store = await open();
    const key = await crypto.subtle.generateKey(aes, false, ['encrypt', 'decrypt']);
    await store.put('a', key);
    store = await reopen(store);
    const restored = await store.get<CryptoKey>('a');
    expect.assert(restored);
    await expect(crypto.subtle.exportKey('raw', restored)).rejects.toMatchObject({
      name: expect.stringMatching(/^InvalidAccess(Error|Exception)$/),
    });
    const algorithm = { name: 'AES-GCM', iv: new Uint8Array(12) };
    const ciphertext = await crypto.subtle.encrypt(algorithm, restored, Uint8Array.of(1));
    expect(new Uint8Array(await crypto.subtle.decrypt(algorithm, key, ciphertext))).toEqual(
      Uint8Array.of(1),
    );
    await store.delete('a');
    expect(await store.get('a')).toBeUndefined();
    await store.put('b', key);
    await store.clear();
    expect(await store.get('b')).toBeUndefined();
  });

  it.each(['put', 'putIfAbsent'] as const)('%s persists only the bytes in view', async (method) => {
    let store = await open();
    await store[method]('a', new Uint8Array(112).fill(5).subarray(32, 80));
    store = await reopen(store);
    const stored = await store.get<Uint8Array>('a');
    expect(stored).toEqual(new Uint8Array(48).fill(5));
    expect(stored?.buffer.byteLength).toBe(48);
  });

  it.each(['put', 'putIfAbsent'] as const)('%s refuses extractable keys', async (method) => {
    const store = await open();
    await store.put('a', 'old');
    const secret = await crypto.subtle.generateKey(aes, true, ['encrypt']);
    const ecdsa = { name: 'ECDSA', namedCurve: 'P-256' };
    const pair = await crypto.subtle.generateKey(ecdsa, true, ['sign', 'verify']);
    for (const key of [secret, pair.privateKey]) {
      await expect(store[method]('a', key)).rejects.toBeInstanceOf(ExtractableKeyError);
      await expect(store[method]('b', key)).rejects.toBeInstanceOf(ExtractableKeyError);
    }
    expect(await store.get('a')).toBe('old');
    expect(await store.get('b')).toBeUndefined();
    await store[method]('public', pair.publicKey);
    expect(await store.get('public')).toMatchObject({ type: 'public' });
  });

  it('stores exactly the winning value across concurrent writers', async () => {
    const first = await open();
    const second = backend === 'memory' ? first : await open();
    const results = await Promise.all([
      first.putIfAbsent('k', { id: 0 }),
      second.putIfAbsent('k', { id: 1 }),
    ]);
    expect([...results].sort()).toEqual([false, true]);
    expect(await first.get('k')).toEqual({ id: results.indexOf(true) });
  });

  it('rejects uncloneable writes without modifying storage', async () => {
    const store = await open();
    const invalid = new Proxy({}, {});
    await expect(store.put('a', invalid)).rejects.toMatchObject({ name: 'DataCloneError' });
    await expect(store.putIfAbsent('a', invalid)).rejects.toMatchObject({ name: 'DataCloneError' });
    expect(await store.get('a')).toBeUndefined();
  });
});

it('isolates databases and rejects operations on a closed connection', async () => {
  const first = await openIdbStore({ dbName: 'a' });
  const second = await openIdbStore({ dbName: 'b' });
  await first.put('k', true);
  expect(await second.get('k')).toBeUndefined();
  first.close();
  for (const op of [
    () => first.get('k'),
    () => first.put('k', true),
    () => first.putIfAbsent('k', true),
    () => first.delete('k'),
    () => first.clear(),
  ]) {
    await expect(op()).rejects.toMatchObject({ name: 'InvalidStateError' });
  }
});

it('reports denied access without providing a fallback', async () => {
  const cause = new DOMException('Denied', 'SecurityError');
  vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
    throw cause;
  });
  const opening = openIdbStore(options);
  await expect(opening).rejects.toBeInstanceOf(KeyStoreUnavailableError);
  await expect(opening).rejects.toMatchObject({ code: 'KEYSTORE_UNAVAILABLE', cause });
  expect(await indexedDB.databases()).toEqual([]);
});

it('rejects blocked opens and cancels a late upgrade', async () => {
  const request = new IDBOpenDBRequest();
  vi.spyOn(indexedDB, 'open').mockReturnValueOnce(request);
  const opening = openIdbStore(options);
  const event = new Event('blocked') as IDBVersionChangeEvent;
  request.onblocked?.call(request, event);
  await expect(opening).rejects.toBeInstanceOf(KeyStoreUnavailableError);
  const transaction = { abort: vi.fn() };
  const names = { contains: () => true };
  const db = { createObjectStore: vi.fn(), close: vi.fn(), objectStoreNames: names };
  Object.defineProperties(request, { transaction: { value: transaction }, result: { value: db } });
  request.onupgradeneeded?.call(request, event);
  expect(transaction.abort).toHaveBeenCalledOnce();
  expect(db.createObjectStore).not.toHaveBeenCalled();
  request.onsuccess?.call(request, event);
  expect(db.close).toHaveBeenCalledOnce();
});

it.each(['put', 'add'] as const)('rejects an aborted %s and stores nothing', async (method) => {
  const store = await openIdbStore(options);
  const original = Reflect.get(IDBObjectStore.prototype, method) as IDBObjectStore['put'];
  const abort = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
    const request = original.apply(this, args);
    request.addEventListener('success', () => {
      this.transaction.abort();
    });
    return request;
  };
  vi.spyOn(IDBObjectStore.prototype, method).mockImplementationOnce(abort);
  const write = method === 'put' ? store.put('a', true) : store.putIfAbsent('a', true);
  await expect(write).rejects.toThrow('Transaction aborted');
  expect(await store.get('a')).toBeUndefined();
});

it('rejects a missing object store', async () => {
  (await openIdbStore(options)).close();
  await expect(openIdbStore({ dbName: 'device' })).rejects.toBeInstanceOf(KeyStoreUnavailableError);
});

it('maps asynchronous open failures and preserves the cause', async () => {
  const request = indexedDB.open(options.dbName, 2);
  await new Promise((resolve) => (request.onsuccess = resolve));
  request.result.close();
  await expect(openIdbStore(options)).rejects.toMatchObject({
    code: 'KEYSTORE_UNAVAILABLE',
    cause: { name: 'VersionError' },
  });
});
