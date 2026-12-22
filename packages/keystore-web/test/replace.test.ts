import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openIdbStore, ExtractableKeyError, type KeyValueStore } from '@moneta/keystore-web';
import { createMemoryStore } from '@moneta/keystore-web/testing';

beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal('indexedDB', new IDBFactory());
});

const options = { dbName: 'device' };
const yes = () => true;
const aesKey = (extractable: boolean) =>
  crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, extractable, ['encrypt']);

describe.each(['memory', 'indexedDB'])('%s replace', (backend) => {
  const open = async (): Promise<KeyValueStore> =>
    backend === 'memory' ? createMemoryStore() : openIdbStore(options);

  it('writes only when the predicate returns exactly true', async () => {
    const store = await open();
    const seen: unknown[] = [];
    expect(await store.replace('k', 'a', (current) => !seen.push(current))).toBe(false);
    expect(await store.get('k')).toBeUndefined();
    expect(await store.replace('k', ['a'], yes)).toBe(true);
    const mutate = (current: unknown) => !(current as string[]).push('x');
    expect(await store.replace('k', 'b', mutate)).toBe(false);
    const truthy = (async () => false) as unknown as () => boolean;
    expect(await store.replace('k', 'b', truthy)).toBe(false);
    expect(await store.get('k')).toEqual(['a']);
    expect(await store.replace('k', 'b', (current) => Array.isArray(current))).toBe(true);
    expect(await store.get('k')).toBe('b');
    expect(seen).toEqual([undefined]);
    const value = { n: 1 };
    const writing = store.replace('k', value, yes);
    value.n = 2;
    await writing;
    expect(await store.get('k')).toEqual({ n: 1 });
  });

  it('lets exactly one of two concurrent replacements of the same value win', async () => {
    const first = await open();
    const second = backend === 'memory' ? first : await open();
    await first.put('k', 'old');
    const stale = (current: unknown) => current === 'old';
    const results = await Promise.all([
      first.replace('k', 'first', stale),
      second.replace('k', 'second', stale),
    ]);
    expect([...results].sort()).toEqual([false, true]);
    expect(await first.get('k')).toBe(results[0] ? 'first' : 'second');
  });

  it('rejects with the predicate error and keeps the old value', async () => {
    const store = await open();
    await store.put('k', 'old');
    for (const error of [new RangeError('no'), undefined as unknown as Error]) {
      const replacing = store.replace('k', 'new', () => {
        throw error;
      });
      await expect(replacing).rejects.toBe(error);
    }
    expect(await store.get('k')).toBe('old');
  });

  it.each(['put', 'putIfAbsent', 'replace'] as const)(
    '%s refuses values that bypass the types',
    async (method) => {
      const store = await open();
      await store.put('k', 'old');
      const write = (key: string, value: unknown) => store[method](key, value as string, yes);
      const key = await aesKey(false);
      const bytes = Uint8Array.of(1);
      const views = [new DataView(bytes.buffer), new Uint16Array(1), new ArrayBuffer(1)];
      const nested = [{ a: bytes }, [[key]], { a: { b: new ArrayBuffer(1) } }];
      for (const value of [...views, ...nested, new Map([['a', key]])]) {
        await expect(write('k', value)).rejects.toBeInstanceOf(TypeError);
        await expect(write('absent', value)).rejects.toBeInstanceOf(TypeError);
      }
      expect(await store.get('k')).toBe('old');
      expect(await store.get('absent')).toBeUndefined();
      await expect(write('k', await aesKey(true))).rejects.toBeInstanceOf(ExtractableKeyError);
      await expect(write('k', new Proxy({}, {}))).rejects.toMatchObject({ name: 'DataCloneError' });
      await write('view', new Uint8Array(8).fill(5).subarray(2, 4));
      expect((await store.get<Uint8Array>('view'))?.buffer.byteLength).toBe(2);
      const loop: unknown[] = [Object.assign(Object.create(null), { a: null })];
      loop.push(loop);
      await write('loop', loop);
      expect(await store.get<string[]>('loop')).toHaveLength(2);
    },
  );
});

it('rejects a failed or aborted IndexedDB write and keeps the old value', async () => {
  const store = await openIdbStore(options);
  await store.put('k', 'old');
  const full = new DOMException('Full', 'QuotaExceededError');
  const original = Reflect.get(IDBObjectStore.prototype, 'put');
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
    throw full;
  });
  await expect(store.replace('k', 'new', yes)).rejects.toBe(full);
  put.mockImplementationOnce(function (this: IDBObjectStore, ...args) {
    const request = original.apply(this, args);
    request.addEventListener('success', () => {
      this.transaction.abort();
    });
    return request;
  });
  await expect(store.replace('k', 'new', yes)).rejects.toThrow('Transaction aborted');
  expect(await store.get('k')).toBe('old');
  store.close();
  await expect(store.replace('k', 'new', yes)).rejects.toMatchObject({ name: 'InvalidStateError' });
});
