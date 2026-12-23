import { generateSpaceKey, type PickledKeys } from '@moneta/crypto';
import { PickleVault, VaultError, VaultStaleError, WebKeyStore } from '@moneta/keystore-web';
import { createMemoryStore } from '@moneta/keystore-web/testing';
import { expect, it, vi } from 'vitest';

const owner = { userId: 'u_alice', serverName: 'example.org', deviceId: 'device-a' };
const keys = (): PickledKeys => ({
  umkSecret: generateSpaceKey(),
  uekSecret: generateSpaceKey(),
  spaceKeys: [],
});

async function setup() {
  const store = createMemoryStore();
  const keyStore = await WebKeyStore.open({ store });
  const raw = generateSpaceKey();
  const randomKey = vi.fn(() => raw.slice());
  const vault = await PickleVault.create({ store, keyStore, randomKey });
  return { store, keyStore, randomKey, raw, vault };
}

it('round-trips, persists only protected bytes and clears raw key copies', async () => {
  const { store, keyStore, randomKey, raw, vault } = await setup();
  const writes = vi.spyOn(store, 'updateIf');
  const unwrap = vi.spyOn(keyStore, 'unwrap');
  const first = keys();
  const revision = await vault.save(first, owner, null);
  expect(await vault.load(owner)).toEqual({ keys: first, revision });
  for (const [, , records] of writes.mock.calls) {
    for (const value of Object.values(records)) {
      for (const secret of [raw, first.umkSecret, first.uekSecret]) {
        expect(Buffer.from(value as Uint8Array).includes(Buffer.from(secret))).toBe(false);
      }
    }
  }
  expect(randomKey.mock.results[0]?.value).toEqual(new Uint8Array(32));
  for (const result of unwrap.mock.results) expect(await result.value).toEqual(new Uint8Array(32));

  await vault.wipe();
  expect(await vault.load(owner)).toBeUndefined();
  await expect(vault.save(first, owner, revision)).rejects.toBeInstanceOf(VaultStaleError);
  expect(await store.get('pickle-key')).toBeUndefined();
  randomKey.mockImplementation(() => generateSpaceKey().slice());
  expect(await vault.save(first, owner, null)).not.toBe(revision);
  const newWrap = await store.get<Uint8Array>('pickle-key');
  expect(await keyStore.unwrap(newWrap!)).not.toEqual(raw);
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
