import { generateSpaceKey, type PickledKeys } from '@moneta/crypto';
import {
  type KeyValueStore,
  PickleVault,
  VaultError,
  VaultStaleError,
  WebKeyStore,
} from '@moneta/keystore-web';
import { createMemoryStore } from '@moneta/keystore-web/testing';
import { expect, it, vi } from 'vitest';

const owner = { userId: 'u_alice', serverName: 'example.org', deviceId: 'device-a' };
const keys = (): PickledKeys => ({
  umkSecret: generateSpaceKey(),
  uekSecret: generateSpaceKey(),
  spaceKeys: [],
});

async function setup(store = createMemoryStore()) {
  const keyStore = await WebKeyStore.open({ store });
  const raw = generateSpaceKey();
  const randomKey = vi.fn(() => raw.slice());
  const vault = await PickleVault.create({ store, keyStore, randomKey });
  return { store, keyStore, randomKey, raw, vault };
}

it('round-trips, persists only protected bytes and clears raw key copies', async () => {
  const memory = createMemoryStore();
  type Value = Parameters<KeyValueStore['put']>[1];
  const writes: Value[] = [];
  const record = (...values: Value[]) => writes.push(...structuredClone(values));
  const { store, keyStore, randomKey, raw, vault } = await setup({
    ...memory,
    put: (...args) => {
      record(args[1]);
      return memory.put(...args);
    },
    putIfAbsent: (...args) => {
      record(args[1]);
      return memory.putIfAbsent(...args);
    },
    replace: (...args) => {
      record(args[1]);
      return memory.replace(...args);
    },
    putAllIfAbsent: (...args) => {
      record(...Object.values(args[1]));
      return memory.putAllIfAbsent(...args);
    },
    updateIf: (...args) => {
      record(...Object.values(args[2]));
      return memory.updateIf(...args);
    },
  });
  const unwrap = vi.spyOn(keyStore, 'unwrap');
  const first = keys();
  const revision = await vault.save(first, owner, null);
  expect(await vault.load(owner)).toEqual({ keys: first, revision });
  expect(randomKey.mock.results[0]?.value).toEqual(new Uint8Array(32));
  for (const result of unwrap.mock.results) expect(await result.value).toEqual(new Uint8Array(32));

  await vault.wipe();
  expect(await vault.load(owner)).toBeUndefined();
  await expect(vault.save(first, owner, revision)).rejects.toBeInstanceOf(VaultStaleError);
  expect(await store.get('pickle-key')).toBeUndefined();
  const nextRaw = generateSpaceKey();
  randomKey.mockImplementation(() => nextRaw.slice());
  expect(await vault.save(first, owner, null)).not.toBe(revision);
  const newWrap = await store.get<Uint8Array>('pickle-key');
  expect(await keyStore.unwrap(newWrap!)).not.toEqual(raw);
  for (const value of writes) {
    if (value instanceof CryptoKey) continue;
    const json = JSON.stringify(value, (_, item: unknown) =>
      item instanceof Uint8Array ? Array.from(item) : item,
    );
    const bytes = Buffer.from(value instanceof Uint8Array ? value : json);
    for (const secret of [raw, nextRaw, first.umkSecret, first.uekSecret]) {
      const key = Buffer.from(secret);
      expect(bytes.includes(key)).toBe(false);
      expect(json.includes(key.join(','))).toBe(false);
      expect(json.includes(key.toString('hex'))).toBe(false);
      expect(json.includes(key.toString('base64url'))).toBe(false);
      expect(json.includes(key.toString('base64').replace(/=+$/, ''))).toBe(false);
    }
  }
});

it('rejects a save when the revision matches but the wrapped key is gone', async () => {
  const { store, randomKey, vault } = await setup();
  const first = keys();
  const revision = await vault.save(first, owner, null);
  const pickle = await store.get('pickle');
  await store.delete('pickle-key');
  randomKey.mockClear();
  await expect(vault.save(keys(), owner, revision)).rejects.toBeInstanceOf(VaultStaleError);
  expect(randomKey).not.toHaveBeenCalled();
  expect(await store.get('pickle-key')).toBeUndefined();
  expect(await store.get('pickle')).toEqual(pickle);
});

it('rejects changed owners, damaged pickle bytes and a foreign or missing wrap', async () => {
  const { store, vault } = await setup();
  await vault.save(keys(), owner, null);
  for (const field of ['userId', 'deviceId', 'serverName'] as const) {
    await expect(vault.load({ ...owner, [field]: 'other' })).rejects.toBeInstanceOf(VaultError);
  }
  const blob = (await store.get<Uint8Array>('pickle'))!;
  const damaged = blob.slice();
  damaged[damaged.length - 1] = damaged.at(-1)! ^ 1;
  await store.put('pickle', damaged);
  await expect(vault.load(owner)).rejects.toBeInstanceOf(VaultError);
  await store.put('pickle', blob);
  const foreign = await WebKeyStore.open({ store: createMemoryStore() });
  await store.put('pickle-key', await foreign.wrap(generateSpaceKey()));
  await expect(vault.load(owner)).rejects.toBeInstanceOf(VaultError);
  await store.delete('pickle-key');
  await expect(vault.load(owner)).rejects.toBeInstanceOf(VaultError);
});

it('rejects an uninitialized store and invalid raw key lengths', async () => {
  const { store, keyStore, randomKey, vault } = await setup();
  await expect(
    PickleVault.create({ store: createMemoryStore(), keyStore, randomKey }),
  ).rejects.toBeInstanceOf(VaultError);
  randomKey.mockReturnValueOnce(Uint8Array.of(1));
  await expect(vault.save(keys(), owner, null)).rejects.toBeInstanceOf(VaultError);
  expect(await store.get('pickle-key')).toBeUndefined();
});

it('lets exactly one of two parallel first saves win', async () => {
  const { store, keyStore, vault } = await setup();
  const second = await PickleVault.create({ store, keyStore, randomKey: generateSpaceKey });
  const [a, b] = [keys(), keys()];
  const results = await Promise.allSettled([
    vault.save(a, owner, null),
    second.save(b, owner, null),
  ]);
  const winner = results.findIndex((result) => result.status === 'fulfilled');
  expect(results[1 - winner]).toMatchObject({
    status: 'rejected',
    reason: expect.any(VaultStaleError),
  });
  expect(await vault.load(owner)).toMatchObject({ keys: [a, b][winner] });
});
