import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import {
  generateSpaceKey,
  generateUserKeys,
  openKey,
  sealKey,
  signObject,
  uekBindingCodec,
  verifyObject,
} from '@moneta/crypto';
import { openIdbStore, PickleVault, VaultStaleError, WebKeyStore } from '@moneta/keystore-web';

const owner = {
  userId: 'u_aaaaaaaaaaaaaaaaaaaaaaaaaa',
  serverName: 'example.org',
  deviceId: '01900000-0000-7000-8000-000000000001',
};
const secrets = ({ umk, uek }: ReturnType<typeof generateUserKeys>) => ({
  umkSecret: umk.secretKey,
  uekSecret: uek.secretKey,
  spaceKeys: [],
});

it('reopens usable identity keys, preserves a rotation, and wipes on logout', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const connect = async () => {
    const store = await openIdbStore({ dbName: 'identity' });
    const keyStore = await WebKeyStore.open({ store });
    const vault = await PickleVault.create({ store, keyStore, randomKey: generateSpaceKey });
    return { store, keyStore, vault };
  };
  const original = generateUserKeys();
  const initial = await connect();
  await initial.keyStore.generateSigningKey();
  const revision = await initial.vault.save(secrets(original), owner, null);
  initial.store.close();

  const a = await connect();
  const b = await connect();
  const loaded = (await a.vault.load(owner))!;
  expect(loaded.revision).toBe(revision);
  const binding = { ...owner, uekPub: original.uek.publicKey };
  const signature = signObject(uekBindingCodec, binding, loaded.keys.umkSecret);
  expect(verifyObject(uekBindingCodec, binding, signature, original.umk.publicKey)).toEqual({
    ok: true,
  });
  const info = new Uint8Array();
  const message = generateSpaceKey();
  const { enc, ciphertext } = sealKey(original.uek.publicKey, info, message);
  expect(openKey(loaded.keys.uekSecret, info, enc, ciphertext)).toEqual(message);

  const rotated = secrets(generateUserKeys());
  const next = await b.vault.save(rotated, owner, revision);
  await expect(a.vault.save(loaded.keys, owner, revision)).rejects.toBeInstanceOf(VaultStaleError);
  expect(await a.vault.load(owner)).toEqual({ keys: rotated, revision: next });
  await b.keyStore.wipe();
  a.store.close();
  b.store.close();
  const reopened = await openIdbStore({ dbName: 'identity' });
  for (const record of ['generation', 'hwk', 'dsk-public', 'dsk-private', 'pickle', 'pickle-key']) {
    expect(await reopened.get(record)).toBeUndefined();
  }
  reopened.close();
});
