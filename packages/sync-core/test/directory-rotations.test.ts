import { generateUserKeys, signObject, uekBindingCodec, umkRotationCodec } from '@moneta/crypto';
import type { UserKeys } from '@moneta/crypto';
import { beforeEach, expect, it } from 'vitest';
import { MemoryTrustStore } from '../src/local/trust-store.js';
import { mergeDirectory } from '../src/sync/directory.js';

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const me = { userId: 'u_me', serverName: 'a.example' };
const bob = { userId: 'u_bob', serverName: 'a.example' };
type User = typeof bob;

const binding = (keys: UserKeys, user: User = bob, uekPub = keys.uek.publicKey) => {
  const signature = signObject(uekBindingCodec, { ...user, uekPub }, keys.umk.secretKey);
  return { object: { ...user, uekPub: b64(uekPub) }, signature: b64(signature) };
};
const rotation = (from: UserKeys, to: UserKeys, user: User = bob) => {
  const body = {
    ...user,
    oldUmkPub: from.umk.publicKey,
    newUmkPub: to.umk.publicKey,
    newUekPub: to.uek.publicKey,
  };
  return {
    object: {
      ...user,
      oldUmkPub: b64(body.oldUmkPub),
      newUmkPub: b64(body.newUmkPub),
      newUekPub: b64(body.newUekPub),
    },
    signatures: {
      old: b64(signObject(umkRotationCodec, body, from.umk.secretKey)),
      new: b64(signObject(umkRotationCodec, body, to.umk.secretKey)),
    },
  };
};
const directory = (keys: UserKeys, parts: object = {}, user: User = bob) => ({
  ...user,
  umkPub: b64(keys.umk.publicKey),
  uekBinding: binding(keys, user),
  devices: [] as unknown[],
  revocations: [] as unknown[],
  rotations: [] as unknown[],
  ...parts,
});
let store: MemoryTrustStore;
let own: UserKeys;
let A: UserKeys;
let B: UserKeys;
let C: UserKeys;

beforeEach(async () => {
  store = new MemoryTrustStore();
  [own, A, B, C] = [1, 2, 3, 4].map(generateUserKeys) as [UserKeys, UserKeys, UserKeys, UserKeys];
  await store.pin('own', { ...me, umkPub: own.umk.publicKey });
  await store.pin('contact', { ...bob, umkPub: A.umk.publicKey });
});

const openEvidence = () => Promise.resolve(undefined);
const merge = (served: unknown) =>
  mergeDirectory(store, { ownUser: me, heldCerts: [], openEvidence }, bob, served);
const newKeys = async (served: unknown) =>
  (await merge(served)).trustedRotations.map((s) =>
    Buffer.from(s.rotation.newUmkPub).toString('hex'),
  );
const hexOf = (keys: UserKeys) => Buffer.from(keys.umk.publicKey).toString('hex');

it('lists the chain into the pin, also after a restart and on a bad answer', async () => {
  const first = await newKeys(directory(B, { rotations: [rotation(A, B)] }));
  expect(first).toEqual([hexOf(B)]);
  const second = await newKeys(directory(C, { rotations: [rotation(B, C)] }));
  expect(second).toEqual([hexOf(B), hexOf(C)]);
  expect(await newKeys(directory(C))).toEqual(second);
  expect(await newKeys({})).toEqual(second);
});

it('does not list a rotation that has no link to the pinned UMK', async () => {
  const [D, E] = [generateUserKeys(), generateUserKeys()];
  expect(await newKeys(directory(A, { rotations: [rotation(D, E)] }))).toEqual([]);
  expect((await store.signed()).rotations).toHaveLength(1);
  expect(await newKeys({})).toEqual([]);
});

it('does not list rival rotations that are blocked', async () => {
  const rivals = [rotation(A, B), rotation(A, C)];
  expect(await newKeys(directory(B, { rotations: rivals }))).toEqual([]);
});
