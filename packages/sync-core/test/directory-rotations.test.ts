import {
  crossSignCodec,
  generateUserKeys,
  signObject,
  uekBindingCodec,
  umkRotationCodec,
} from '@moneta/crypto';
import type { RecordEnvelope, UserKeys } from '@moneta/crypto';
import { beforeEach, expect, it } from 'vitest';
import { MemoryTrustStore } from '../src/local/trust-store.js';
import { ingestPersonal, mergeDirectory } from '../src/sync/directory.js';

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
  signedA = undefined;
  store = new MemoryTrustStore();
  [own, A, B, C] = [1, 2, 3, 4].map(generateUserKeys) as [UserKeys, UserKeys, UserKeys, UserKeys];
  await store.pin('own', { ...me, umkPub: own.umk.publicKey });
  await store.pin('contact', { ...bob, umkPub: A.umk.publicKey });
});

let signedA: unknown;
const openEvidence = () => Promise.resolve(signedA);
// The own UMK cross-signs a key (A unless told), so the judgement is anchored there.
const verify = async (keys = A) => {
  const object = { ...bob, umkPub: keys.umk.publicKey };
  const signature = b64(signObject(crossSignCodec, object, own.umk.secretKey));
  const payload = { kind: 'cross_sign', object: { ...bob, umkPub: b64(object.umkPub) }, signature };
  signedA = payload;
  const id = '01890a5d-ac96-774b-bcce-b302099a0001';
  const copy: RecordEnvelope = {
    ...{ spaceId: id, recordId: id, authorDeviceId: id, epoch: 0 },
    ...{ schemaVersion: 1, format: 1, version: 1, devSeq: 1 },
    ...{ prevHash: new Uint8Array(32), nonce: new Uint8Array(24) },
    ...{ ciphertext: new Uint8Array(16), signature: new Uint8Array(64) },
  };
  await ingestPersonal(store, me, [{ copy, payload }]);
};
const merge = (served: unknown) =>
  mergeDirectory(store, { ownUser: me, heldCerts: [], openEvidence }, bob, served);
const newKeys = async (served: unknown) =>
  (await merge(served)).trustedRotations.map((s) =>
    Buffer.from(s.rotation.newUmkPub).toString('hex'),
  );
const hexOf = (keys: UserKeys) => Buffer.from(keys.umk.publicKey).toString('hex');

it('lists the chain into the pin, also after a restart; also on a bad answer', async () => {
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

it('lists nothing while a rotation back to the pinned UMK raises W1b', async () => {
  const served = directory(A, { rotations: [rotation(A, B), rotation(B, A)] });
  for (const answer of [served, directory(A)]) {
    const result = await merge(answer);
    expect(result.warnings.map((w) => w.code)).toContain('W1b');
    expect(result.trustedRotations).toEqual([]);
  }
  expect(await newKeys({})).toEqual([]);
});

it('lists the rotation the pinned key signed, not a once blocked cycle behind it', async () => {
  await merge(directory(B, { rotations: [rotation(B, C), rotation(C, B)] }));
  await verify();
  const served = directory(A, { rotations: [rotation(B, A)] });
  for (const answer of [served, directory(A), {}])
    expect(await newKeys(answer)).toEqual([hexOf(A)]);
});

it('leaves an unlinked rotation out even when the judgement passes', async () => {
  await verify();
  const [D, E] = [generateUserKeys(), generateUserKeys()];
  const result = await merge(directory(A, { rotations: [rotation(D, E)] }));
  expect(result.warnings.map((w) => w.code)).not.toContain('W1b');
  expect(result.trustedRotations).toEqual([]);
});

it.each([
  ['is malformed', () => ({})],
  ['is signed by another key', () => binding(C)],
  ['names another UEK', () => binding(B, bob, C.uek.publicKey)],
])('lists nothing for a first use whose binding %s', async (_name, uekBinding) => {
  store = new MemoryTrustStore();
  await store.pin('own', { ...me, umkPub: own.umk.publicKey });
  const served = directory(B, { rotations: [rotation(A, B)], uekBinding: uekBinding() });
  expect(await newKeys(served)).toEqual([]);
  expect(await store.getPin('contact', bob)).toBeUndefined();
});

it('keeps the accepted rotation through a repin onto a verified key', async () => {
  await verify(B);
  const result = await merge(directory(B, { rotations: [rotation(A, B)] }));
  expect(result.warnings.map((w) => w.code)).toEqual(['W1']);
  expect(result.recipient).toBeDefined();
  expect(result.trustedRotations.map((s) => s.rotation.newUmkPub)).toEqual([B.umk.publicKey]);
});

it('lists it again when the first result was lost', async () => {
  await verify(B);
  const served = directory(B, { rotations: [rotation(A, B)] });
  for (const answer of [served, served, directory(B), {}])
    expect(await newKeys(answer)).toEqual([hexOf(B)]);
});

it('lists it on the retry of a merge that failed right after the repin', async () => {
  await verify(B);
  const served = directory(B, { rotations: [rotation(A, B)] });
  const signed = store.signed.bind(store);
  const repin = store.repin.bind(store);
  store.repin = async (...args) => {
    await repin(...args);
    store.signed = () => Promise.reject(new Error('disk'));
  };
  await expect(merge(served)).rejects.toThrow('disk');
  Object.assign(store, { signed, repin });
  expect((await store.getPin('contact', bob))?.umkPub).toEqual(B.umk.publicKey);
  const retry = await merge(served);
  expect(retry.recipient).toBeDefined();
  expect(retry.trustedRotations.map((s) => s.rotation.newUmkPub)).toEqual([B.umk.publicKey]);
});

it('keeps it too when a concurrent merge did the repin', async () => {
  await verify(B);
  const served = directory(B, { rotations: [rotation(A, B)] });
  const both = await Promise.all([newKeys(served), newKeys(served)]);
  expect(both).toEqual([[hexOf(B)], [hexOf(B)]]);
});

it('lists a rotation once, and none for a repin that raises W1b', async () => {
  expect(await newKeys(directory(B, { rotations: [rotation(A, B)] }))).toEqual([hexOf(B)]);
  store = new MemoryTrustStore();
  await store.pin('own', { ...me, umkPub: own.umk.publicKey });
  await store.pin('contact', { ...bob, umkPub: A.umk.publicKey });
  const repin = store.repin.bind(store);
  // A rival rotation lands together with the repin.
  store.repin = async (...args) => {
    await repin(...args);
    await merge({ ...directory(C, { rotations: [rotation(B, C), rotation(B, A)] }) });
  };
  expect(await newKeys(directory(B, { rotations: [rotation(A, B)] }))).toEqual([]);
});
