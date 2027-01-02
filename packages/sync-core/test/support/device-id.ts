import { deriveDeviceId, MemoryKeyStore, publicKeyFromJwk, type UserRef } from '@moneta/crypto';

export async function fixtureDevice(owner: UserRef) {
  const store = new MemoryKeyStore();
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  return { store, dskPub, deviceId: deriveDeviceId(owner, dskPub) };
}
