import { IDBDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { generateSpaceKey } from '@moneta/crypto';
import { openIdbStore, PickleVault, VaultStaleError, WebKeyStore } from '@moneta/keystore-web';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('removes both vault records from IndexedDB after a wipe and reopen', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const dbName = 'vault-wipe';
  const store = await openIdbStore({ dbName });
  const keyStore = await WebKeyStore.open({ store });
  const vault = await PickleVault.create({ store, keyStore, randomKey: generateSpaceKey });
  const owner = { userId: 'u_alice', serverName: 'example.org', deviceId: 'a' };
  const keys = { umkSecret: generateSpaceKey(), uekSecret: generateSpaceKey(), spaceKeys: [] };
  try {
    await vault.save(keys, owner, null);
    expect(await store.get('pickle')).toBeInstanceOf(Uint8Array);
    expect(await store.get('pickle-key')).toBeInstanceOf(Uint8Array);
    await vault.wipe();
  } finally {
    store.close();
  }
  const reopened = await openIdbStore({ dbName });
  try {
    expect(await reopened.get('pickle')).toBeUndefined();
    expect(await reopened.get('pickle-key')).toBeUndefined();
  } finally {
    reopened.close();
  }
});

it.each(['vault wipe', 'logout'])(
  'rejects a suspended first save after %s on another connection',
  async (race) => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const transactions = vi.spyOn(IDBDatabase.prototype, 'transaction');
    const a = await openIdbStore({ dbName: 'race' });
    const b = await openIdbStore({ dbName: 'race' });
    const keyStore = await WebKeyStore.open({ store: a });
    const oldDevice = await WebKeyStore.open({ store: b });
    const updateIf = a.updateIf.bind(a);
    const owner = { userId: 'u_alice', serverName: 'example.org', deviceId: 'a' };
    const keys = { umkSecret: generateSpaceKey(), uekSecret: generateSpaceKey(), spaceKeys: [] };
    const vault = await PickleVault.create({ store: a, keyStore, randomKey: generateSpaceKey });
    const options = { store: b, keyStore: oldDevice, randomKey: generateSpaceKey };
    const oldVault = await PickleVault.create(options);
    vi.spyOn(a, 'updateIf').mockImplementation(async (...args) => {
      if (Object.hasOwn(args[2], 'pickle')) {
        if (race === 'vault wipe') await oldVault.wipe();
        else await oldDevice.wipe();
        const currentDevice = await WebKeyStore.open({ store: b });
        await b.put('pickle-key', await currentDevice.wrap(generateSpaceKey()));
      }
      return updateIf(...args);
    });
    await expect(vault.save(keys, owner, null)).rejects.toBeInstanceOf(VaultStaleError);
    expect(await b.get('pickle')).toBeUndefined();
    if (race === 'logout') {
      const wrap = await b.get('pickle-key');
      await vault.wipe();
      expect(await b.get('pickle-key')).toEqual(wrap);
    }
    const writes = transactions.mock.calls.filter(([, mode]) => mode === 'readwrite');
    expect(writes.length).toBeGreaterThan(0);
    for (const [, , options] of writes) expect(options?.durability).toBe('strict');
    a.close();
    b.close();
  },
);

it('rolls back all records when a guarded IndexedDB write fails halfway', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const store = await openIdbStore({ dbName: 'abort' });
  await store.put('guard', 'current');
  await store.put('old', 1);
  const full = new DOMException('Full', 'QuotaExceededError');
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
    throw full;
  });
  await expect(store.updateIf(['guard', 'current'], {}, { next: 2 }, ['old'])).rejects.toBe(full);
  expect(await store.get('old')).toBe(1);
  expect(await store.get('next')).toBeUndefined();
  store.close();
});
