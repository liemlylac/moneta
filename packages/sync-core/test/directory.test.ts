import { fixtureDevice } from './support/device-id.js';
import {
  crossSignCodec,
  deviceCertCodec,
  deviceHistoryCodec,
  deviceRevocationCodec,
  generateUserKeys,
  deriveDeviceId,
  signObject,
  uekBindingCodec,
  umkRotationCodec,
} from '@moneta/crypto';
import type { DeviceCert, DeviceRevocation, RecordEnvelope, UserKeys } from '@moneta/crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryTrustStore, type SignedEvidence } from '../src/local/trust-store.js';
import { ingestPersonal, mergeDirectory } from '../src/sync/directory.js';
import type { AdmittedCert, DirectoryResult } from '../src/sync/directory.js';

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const uuid = (n: number) => `01890a5d-ac96-774b-bcce-b302099a${String(n).padStart(4, '0')}`;
const me = { userId: 'u_me', serverName: 'a.example' };
const bob = { userId: 'u_bob', serverName: 'a.example' };
const SPACE = uuid(900);
const bobDevices = (await Promise.all([fixtureDevice(bob), fixtureDevice(bob)])).sort((a, b) =>
  a.deviceId.localeCompare(b.deviceId),
);
const ownDevices = await Promise.all([fixtureDevice(me), fixtureDevice(me)]);
const [DEVICE, OTHER] = bobDevices.map((d) => d.deviceId) as [string, string];
type User = typeof bob;

const cert = (keys: UserKeys, deviceId = DEVICE, user: User = bob, createdAt = 1) => {
  const index = deviceId === OTHER ? 1 : 0;
  const picked = (user === me ? ownDevices : bobDevices)[index];
  const { dskPub } = picked;
  deviceId = picked.deviceId;
  const body: DeviceCert = { ...user, deviceId, dskPub, securityLevel: 'software', createdAt };
  const signature = signObject(deviceCertCodec, body, keys.umk.secretKey);
  return { object: { ...body, dskPub: b64(dskPub) }, signature: b64(signature) };
};
const binding = (keys: UserKeys, user: User = bob, uekPub = keys.uek.publicKey) => {
  const signature = signObject(uekBindingCodec, { ...user, uekPub }, keys.umk.secretKey);
  return { object: { ...user, uekPub: b64(uekPub) }, signature: b64(signature) };
};
const revocation = (
  keys: UserKeys,
  devSeq: number,
  reason: DeviceRevocation['reason'] = 'retired',
  user: User = bob,
) => {
  const cutoffs = [{ spaceId: SPACE, devSeq }];
  const object = {
    ...user,
    deviceId: user === me ? ownDevices[0].deviceId : DEVICE,
    reason,
    revokedAt: 1,
    cutoffs,
  };
  const signature = signObject(deviceRevocationCodec, object, keys.umk.secretKey);
  return { object, signature: b64(signature) };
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
const contact = (keys: UserKeys, user: User = bob) => ({
  kind: 'contact',
  ...user,
  umkPub: b64(keys.umk.publicKey),
  verified: false,
  pinnedAt: 1,
});
const crossSign = (signer: UserKeys, subject: UserKeys, user: User = bob) => {
  const object = { ...user, umkPub: subject.umk.publicKey };
  const signature = signObject(crossSignCodec, object, signer.umk.secretKey);
  return {
    kind: 'cross_sign',
    object: { ...user, umkPub: b64(object.umkPub) },
    signature: b64(signature),
  };
};

let store: MemoryTrustStore;
let own: UserKeys;
let A: UserKeys;
let B: UserKeys;
let C: UserKeys;
let heldCerts: AdmittedCert[];
let records: unknown[];

beforeEach(async () => {
  store = new MemoryTrustStore();
  [own, A, B, C] = [1, 2, 3, 4].map(generateUserKeys) as [UserKeys, UserKeys, UserKeys, UserKeys];
  [heldCerts, records] = [[], []];
  await store.pin('own', { ...me, umkPub: own.umk.publicKey });
});

// The copy stands for the encrypted record; its version points at the decrypted payload.
const openEvidence = async (copy: RecordEnvelope) => records[copy.devSeq - 1];
const copyOf = (payload: unknown, at: Partial<RecordEnvelope> = {}): RecordEnvelope => {
  const devSeq = records.push(payload);
  return {
    ...{ spaceId: SPACE, recordId: uuid(devSeq), authorDeviceId: DEVICE, epoch: 0 },
    ...{ schemaVersion: 1, format: 1, version: 1, devSeq },
    ...{ prevHash: new Uint8Array(32), nonce: new Uint8Array(24) },
    ...{ ciphertext: new Uint8Array(16), signature: new Uint8Array(64).fill(devSeq) },
    ...at,
  };
};
const ingest = (...payloads: unknown[]) =>
  ingestPersonal(
    store,
    me,
    payloads.map((payload) => ({ copy: copyOf(payload), payload })),
  );
const merge = async (served: unknown, user: User = bob) => {
  const context = { ownUser: me, heldCerts, openEvidence };
  const result = await mergeDirectory(store, context, user, served);
  heldCerts = result.certs;
  return result;
};
const write = (payload: unknown, version: number, at: Partial<RecordEnvelope> = {}) =>
  ingestPersonal(store, me, [
    { payload, copy: copyOf(payload, { recordId: uuid(800), version, ...at }) },
  ]);
const codes = (result: DirectoryResult) => result.warnings.map((w) => w.code);
const reasons = (result: { rejected: { kind: string; reason: string }[] }) =>
  result.rejected.map((r) => `${r.kind}:${r.reason}`);
const blockedBy = (result: DirectoryResult) =>
  result.warnings.flatMap((w) => (w.code === 'W1b' ? w.reasons : []));
const pinOf = async (user: User = bob) => (await store.getPin('contact', user))?.umkPub;
const cutoffOf = (result: DirectoryResult) =>
  result.revocations.devices.get(DEVICE)?.cutoffs.get(SPACE);
const verify = async (keys: UserKeys) => {
  await ingest(crossSign(own, keys));
  const held = await pinOf();
  if (held) await store.repin('contact', held, { ...bob, umkPub: keys.umk.publicKey });
};

describe('mergeDirectory', () => {
  it('pins on first use and yields a recipient with the bound UEK', async () => {
    const result = await merge(directory(A, { devices: [cert(A)] }));
    expect(result.recipient).toEqual({ ...bob, uekPub: A.uek.publicKey });
    expect(result.certs.map((c) => c.umkPub)).toEqual([A.umk.publicKey]);
    expect(codes(result)).toEqual(['W11']);
    expect(result.rejected).toEqual([]);
    expect(await pinOf()).toEqual(A.umk.publicKey);
  });

  it('drops W11 once the pinned key is cross-signed by the own UMK', async () => {
    await merge(directory(A));
    await ingest(crossSign(B, A));
    expect(codes(await merge(directory(A)))).toEqual(['W11']);
    await ingest(crossSign(own, A));
    expect(codes(await merge(directory(A)))).toEqual([]);
  });

  it('follows one valid rotation from the pin with a notice', async () => {
    await merge(directory(A));
    const result = await merge(directory(B, { rotations: [rotation(A, B)] }));
    expect(codes(result)).toEqual(['W1', 'W11']);
    expect(result.recipient?.uekPub).toEqual(B.uek.publicKey);
    expect(await pinOf()).toEqual(B.umk.publicKey);
    const later = await merge(directory(B, { rotations: [rotation(A, B)] }));
    expect(codes(later)).toEqual(['W11']);
  });

  it('blocks an unsigned key change and keeps the pin', async () => {
    await merge(directory(A));
    const result = await merge(directory(B));
    expect(blockedBy(result)).toEqual(['no_valid_rotation']);
    expect(result.recipient).toBeUndefined();
    expect(await pinOf()).toEqual(A.umk.publicKey);
  });

  it.each<[string, () => unknown, string]>([
    [
      'bad old signature',
      () => ({
        ...rotation(A, B),
        signatures: { old: rotation(C, B).signatures.old, new: rotation(A, B).signatures.new },
      }),
      'bad_signature',
    ],
    [
      'bad new signature',
      () => ({
        ...rotation(A, B),
        signatures: { old: rotation(A, B).signatures.old, new: rotation(A, C).signatures.new },
      }),
      'bad_signature',
    ],
    ['another server', () => rotation(A, B, { ...bob, serverName: 'b.example' }), 'wrong_user'],
    ['bad shape', () => ({}), 'malformed'],
  ])('blocks on a rotation with a %s and does not store it', async (_, entry, reason) => {
    await merge(directory(A));
    const result = await merge(directory(A, { rotations: [entry()] }));
    expect(reasons(result)).toEqual([`rotation:${reason}`]);
    expect(blockedBy(result)).toEqual(['invalid_rotation']);
    expect(result.recipient).toBeUndefined();
    expect((await store.signed()).rotations).toEqual([]);
  });

  it('keeps conflicting rotations blocked until one new key is verified', async () => {
    await merge(directory(A));
    await verify(A);
    const [D, E, F] = [generateUserKeys(), generateUserKeys(), generateUserKeys()];
    const both = [rotation(A, B), rotation(A, C)];
    const conflict = await merge(directory(B, { rotations: both }));
    expect(blockedBy(conflict)).toEqual(['conflicting_rotations']);
    await ingest(crossSign(C, B));
    expect(blockedBy(await merge(directory(B)))).not.toEqual([]);
    await verify(B);
    // The store and the evidence are all a restart has.
    heldCerts = [];
    const cleared = await merge(directory(B));
    expect(codes(cleared)).toEqual([]);
    expect(cleared.recipient).toBeDefined();
    expect(codes(await merge(directory(B, { rotations: [rotation(A, D)] })))).toEqual([]);
    const fork = [rotation(B, E), rotation(B, F)];
    const again = await merge(directory(E, { rotations: fork }));
    expect(blockedBy(again)).toEqual(['conflicting_rotations']);
    expect(again.recipient).toBeUndefined();
  });

  it('anchors at the nearest verified ancestor of an unverified pin', async () => {
    const D = generateUserKeys();
    await merge(directory(A));
    await verify(A);
    await merge(directory(B, { rotations: [rotation(A, B)] }));
    expect(codes(await merge(directory(B)))).toEqual(['W11']);
    // Unrelated to the anchor: ignored. From the anchor: a conflict.
    expect(codes(await merge(directory(B, { rotations: [rotation(C, D)] })))).toEqual(['W11']);
    const E = generateUserKeys();
    const rival = await merge(directory(B, { rotations: [rotation(A, E)] }));
    expect(blockedBy(rival)).toEqual(['not_from_pinned']);
  });

  it('judges every held rotation when no key is verified', async () => {
    const D = generateUserKeys();
    await merge(directory(A));
    const result = await merge(directory(A, { rotations: [rotation(C, D)] }));
    expect(blockedBy(result)).toEqual(['not_from_pinned']);
  });

  it('blocks a pinned key that was rotated away and back', async () => {
    await merge(directory(A));
    const result = await merge(directory(A, { rotations: [rotation(A, B), rotation(B, A)] }));
    expect(blockedBy(result)).toEqual(['presented_mismatch']);
    expect(result.recipient).toBeUndefined();
  });

  it('follows a later rotation from an unverified pin under a verified ancestor', async () => {
    await merge(directory(A));
    await verify(A);
    await merge(directory(B, { rotations: [rotation(A, B)] }));
    const result = await merge(directory(C, { rotations: [rotation(B, C)] }));
    expect(codes(result)).toEqual(['W1', 'W11']);
    expect(await pinOf()).toEqual(C.umk.publicKey);
  });

  it('counts a cross_sign only for its subject and under the current own UMK', async () => {
    await merge(directory(A));
    await ingest(crossSign(own, A, { ...bob, userId: 'u_carol' }));
    expect(codes(await merge(directory(A)))).toEqual(['W11']);
    await ingest(crossSign(own, A));
    expect(codes(await merge(directory(A)))).toEqual([]);
    await store.repin('own', own.umk.publicKey, { ...me, umkPub: C.umk.publicKey });
    expect(codes(await merge(directory(A)))).toEqual(['W11']);
  });

  it('stops counting a cross_sign whose record no longer counts', async () => {
    await merge(directory(A));
    await ingest(crossSign(own, A));
    records[0] = undefined;
    expect(codes(await merge(directory(A)))).toEqual(['W11']);
  });

  it('keeps the held state of one user out of another', async () => {
    const carol = { ...bob, userId: 'u_carol' };
    const served = { devices: [cert(A)], revocations: [revocation(A, 5)] };
    await merge(directory(A, served));
    await merge(directory(B, { rotations: [rotation(A, B)], ...served }));
    const other = await merge(directory(C, {}, carol), carol);
    expect(codes(other)).toEqual(['W11']);
    expect(other.certs).toEqual([]);
    expect(other.revocations.devices.size).toBe(0);
    expect(other.recipient).toBeDefined();
  });

  it.each<[string, () => object, string]>([
    [
      'certificate',
      () => ({ devices: [{ ...cert(A, DEVICE, bob, 2), signature: cert(A).signature }] }),
      'certificate:not_current_key',
    ],
    [
      'revocation',
      () => ({
        devices: [cert(A)],
        revocations: [{ ...revocation(A, 9), signature: revocation(A, 5).signature }],
      }),
      'revocation:not_current_key',
    ],
  ])('refuses a %s that borrows a held signature', async (_, parts, reason) => {
    await merge(directory(A, { devices: [cert(A)], revocations: [revocation(A, 5)] }));
    const result = await merge(directory(A, parts()));
    expect(reasons(result)).toEqual([reason]);
    expect(codes(result)).toContain('W2');
  });

  it('does not pin an unverified key when another key of the user is verified', async () => {
    await ingest(crossSign(own, A));
    const result = await merge(directory(B));
    expect(blockedBy(result)).toEqual(['unverified_key']);
    expect(await pinOf()).toBeUndefined();
    expect((await merge(directory(A))).recipient).toBeDefined();
  });

  it('stops sealing to a first-use pin once another key was verified on another device', async () => {
    await merge(directory(A));
    await ingest(contact(B), crossSign(own, B));
    const result = await merge(directory(A));
    expect(blockedBy(result)).toEqual(['unverified_key']);
    expect(result.recipient).toBeUndefined();
    expect(blockedBy(await merge(directory(B)))).toEqual(['no_valid_rotation']);
    const rotated = await merge(directory(B, { rotations: [rotation(A, B)] }));
    expect(codes(rotated)).toEqual(['W1']);
    expect(rotated.recipient?.uekPub).toEqual(B.uek.publicKey);
  });

  it('sees a repin that lands while the evidence is decrypted', async () => {
    await merge(directory(A));
    await ingest(crossSign(own, A));
    const [from, to] = [A, B].map((keys) => ({ ...bob, umkPub: keys.umk.publicKey }));
    let opened = 0;
    const open = async (copy: RecordEnvelope) => {
      opened += 1;
      if (opened === 2 && from && to) await store.repin('contact', from.umkPub, to);
      return openEvidence(copy);
    };
    const context = { ownUser: me, heldCerts, openEvidence: open };
    const result = await mergeDirectory(store, context, bob, directory(A));
    expect(opened).toBe(2);
    expect(result.recipient).toBeUndefined();
  });

  it('keeps a revocation across restart and repin, and raises W2 when it is omitted', async () => {
    const served = { devices: [cert(A)], revocations: [revocation(A, 5)] };
    expect(cutoffOf(await merge(directory(A, served)))).toBe(5);
    await store.repin('contact', A.umk.publicKey, { ...bob, umkPub: B.umk.publicKey });
    const omitted = await merge(directory(B, { devices: [cert(B)] }));
    expect(cutoffOf(omitted)).toBe(5);
    expect(codes(omitted)).toContain('W2');
    expect(omitted.recipient).toBeUndefined();
    const back = await merge(directory(B, served));
    expect(codes(back)).not.toContain('W2');
    expect(back.recipient).toBeDefined();
  });

  it('raises W1b and W2 on a swapped UMK after a restart', async () => {
    await merge(directory(A, { revocations: [revocation(A, 5)] }));
    const result = await merge(directory(B));
    expect(codes(result)).toEqual(['W1b', 'W2', 'W11']);
    expect(result.recipient).toBeUndefined();
  });

  it.each<[string, number, DeviceRevocation['reason'], boolean]>([
    ['same', 5, 'compromised', false],
    ['stricter', 4, 'compromised', false],
    ['looser cutoff', 6, 'compromised', true],
    ['weaker reason', 5, 'retired', true],
  ])('compares a re-signed %s copy by its content', async (_, devSeq, reason, omitted) => {
    await merge(directory(A, { revocations: [revocation(A, 5, 'compromised')] }));
    const resigned = [revocation(B, devSeq, reason)];
    const served = { rotations: [rotation(A, B)], revocations: resigned };
    const result = await merge(directory(B, served));
    expect(codes(result).includes('W2')).toBe(omitted);
    expect(result.recipient === undefined).toBe(omitted);
  });

  it('admits nothing new under a replaced UMK, also while W1b is raised', async () => {
    await merge(directory(A, { devices: [cert(A)] }));
    const served = {
      rotations: [rotation(A, B), rotation(A, C)],
      devices: [cert(A), cert(A, OTHER)],
      revocations: [revocation(A, 0)],
    };
    const result = await merge(directory(A, served));
    expect(blockedBy(result)).toEqual(['conflicting_rotations']);
    expect(reasons(result)).toEqual(['revocation:replaced_key', 'certificate:replaced_key']);
    expect(result.certs).toHaveLength(1);
    expect(result.revocations.devices.size).toBe(0);
  });

  it('refuses a revocation or certificate the pinned UMK did not sign', async () => {
    await merge(directory(A));
    const served = { devices: [cert(C)], revocations: [revocation(C, 0)] };
    const result = await merge(directory(A, served));
    expect(reasons(result)).toEqual(['revocation:not_current_key', 'certificate:not_current_key']);
    expect(result.certs).toEqual([]);
    expect((await store.signed()).revocations).toEqual([]);
    expect(result.recipient).toBeDefined();
  });

  it.each<[string, () => unknown[]]>([
    ['omitted', () => []],
    ['served with another signature', () => [{ ...cert(A), signature: cert(C).signature }]],
    ['replaced by a different one', () => [cert(A, DEVICE, bob, 2)]],
    ['contradicted', () => [cert(A), cert(A, DEVICE, bob, 2)]],
  ])('raises W2 when a held certificate is %s', async (_, devices) => {
    await merge(directory(A, { devices: [cert(A)] }));
    const held = heldCerts;
    const result = await merge(directory(A, { devices: devices() }));
    expect(codes(result)).toContain('W2');
    expect(result.recipient).toBeUndefined();
    expect(result.certs).toEqual(held);
  });

  it('allows the certificate of a revoked device to be left out', async () => {
    await merge(directory(A, { devices: [cert(A)] }));
    const result = await merge(directory(A, { revocations: [revocation(A, 1)] }));
    expect(codes(result)).not.toContain('W2');
    expect(result.certs).toHaveLength(1);
  });

  it('keeps the held certificate when the same one is re-signed after a rotation', async () => {
    await merge(directory(A, { devices: [cert(A)] }));
    const served = { rotations: [rotation(A, B)], devices: [cert(B)] };
    const result = await merge(directory(B, served));
    expect(codes(result)).toEqual(['W1', 'W11']);
    expect(result.certs.map((c) => c.umkPub)).toEqual([A.umk.publicKey]);
  });

  it('announces each new own device once, unless it is revoked', async () => {
    const devices = [cert(own, DEVICE, me, 7), cert(own, OTHER, me, 8)];
    const served = { devices, revocations: [revocation(own, 1, 'retired', me)] };
    const first = await merge(directory(own, served, me), me);
    expect(first.warnings).toEqual([{ code: 'W8', deviceId: ownDevices[1].deviceId, at: 8 }]);
    expect(first.recipient).toBeDefined();
    expect((await merge(directory(own, served, me), me)).warnings).toEqual([]);
  });

  it('never moves the own pin on a directory answer', async () => {
    const served = directory(A, { rotations: [rotation(own, A, me)] }, me);
    const result = await merge(served, me);
    expect(blockedBy(result)).toEqual(['own_key_changed']);
    expect(result.recipient).toBeUndefined();
    expect((await store.getPin('own', me))?.umkPub).toEqual(own.umk.publicKey);
  });

  it.each<[string, () => object, string]>([
    ['another user', () => binding(A, me), 'wrong_user'],
    ['another signer', () => binding(C), 'not_current_key'],
    ['a bad shape', () => ({}), 'malformed'],
  ])('yields no recipient and no pin for a UEK of %s', async (_, uekBinding, reason) => {
    const result = await merge(directory(A, { uekBinding: uekBinding() }));
    expect(reasons(result)).toEqual([`uek_binding:${reason}`]);
    expect(result.recipient).toBeUndefined();
    expect(await pinOf()).toBeUndefined();
  });

  it('refuses a UEK other than the one the rotation named', async () => {
    await merge(directory(A));
    const uekBinding = binding(B, bob, C.uek.publicKey);
    const result = await merge(directory(B, { uekBinding, rotations: [rotation(A, B)] }));
    expect(reasons(result)).toEqual(['uek_binding:uek_mismatch']);
    expect(result.recipient).toBeUndefined();
  });

  it.each<[string, unknown, string]>([
    ['not an object', null, 'malformed'],
    ['of another server', { serverName: 'b.example' }, 'wrong_user'],
    ['of another user', { userId: 'u_eve' }, 'wrong_user'],
  ])('rejects an answer that is %s and keeps what is held', async (_, patch, reason) => {
    await merge(directory(A, { devices: [cert(A)], revocations: [revocation(A, 5)] }));
    const served = patch === null ? null : { ...directory(B), ...(patch as object) };
    const result = await merge(served);
    expect(reasons(result)).toEqual([`answer:${reason}`]);
    expect(result.recipient).toBeUndefined();
    expect(result.certs).toEqual(heldCerts);
    expect(cutoffOf(result)).toBe(5);
    expect(await pinOf()).toEqual(A.umk.publicKey);
  });

  it('rejects bad entries one by one', async () => {
    const served = {
      devices: [{}, cert(A, DEVICE, me), cert(A)],
      revocations: 'none',
      rotations: [],
    };
    const result = await merge(directory(A, served));
    expect(reasons(result)).toEqual([
      'revocation:malformed',
      'certificate:malformed',
      'certificate:wrong_user',
    ]);
    expect(result.certs).toHaveLength(1);
  });

  it('throws on a corrupt local store', async () => {
    await merge(directory(A, { devices: [cert(A)] }));
    const [held] = heldCerts;
    heldCerts = [{ ...(held as AdmittedCert), umkPub: C.umk.publicKey }];
    await expect(merge(directory(A))).rejects.toThrow('invalid');
    heldCerts = [];
    await ingest(crossSign(own, A));
    records[0] = { kind: 'cross_sign' };
    await expect(merge(directory(A))).rejects.toThrow('invalid');
  });

  it.each<[string, (held: SignedEvidence) => void]>([
    [
      'revocation',
      (h) => {
        h.revocations.forEach((r) => (r.umkPub = C.umk.publicKey));
      },
    ],
    [
      'rotation',
      (h) => {
        h.rotations.forEach((r) => (r.newSig = r.oldSig));
      },
    ],
  ])('throws on a held %s that no longer verifies', async (_, corrupt) => {
    const rotated = { rotations: [rotation(A, B)], revocations: [revocation(B, 5)] };
    await merge(directory(A, { revocations: [revocation(A, 5)] }));
    await merge(directory(B, rotated));
    const held = await store.signed();
    corrupt(held);
    vi.spyOn(store, 'signed').mockResolvedValue(held);
    await expect(merge(directory(B))).rejects.toThrow('invalid');
  });

  const holdsOnly = async (result: DirectoryResult, reason: string) => {
    expect(blockedBy(result)).toEqual([reason]);
    expect(result.recipient).toBeUndefined();
  };
  const before = (method: 'pin' | 'repin' | 'addRevocation', write: () => Promise<unknown>) => {
    const real = store[method].bind(store) as (...args: unknown[]) => Promise<never>;
    vi.spyOn(store, method).mockImplementationOnce(async (...args: unknown[]) => {
      await write();
      return real(...args);
    });
  };
  const moveTo = (keys: UserKeys) => () =>
    store.repin('contact', A.umk.publicKey, { ...bob, umkPub: keys.umk.publicKey });

  it('gives at most one recipient to concurrent first uses of two keys', async () => {
    const both = await Promise.all([merge(directory(A)), merge(directory(B))]);
    const [won, ...others] = both.filter((r) => r.recipient);
    expect(others).toEqual([]);
    const pinned = Buffer.from((await pinOf()) ?? []);
    expect(won?.recipient?.uekPub).toEqual((pinned.equals(A.umk.publicKey) ? A : B).uek.publicKey);
    expect(both.flatMap(blockedBy)).toEqual(['no_valid_rotation']);
  });

  it.each(['pin', 'repin'] as const)('blocks when another writer wins the %s', async (method) => {
    if (method === 'repin') await merge(directory(A));
    const other = { ...bob, umkPub: C.umk.publicKey };
    before(method, method === 'pin' ? () => store.pin('contact', other) : moveTo(C));
    const result = await merge(directory(B, { rotations: [rotation(A, B)], devices: [cert(B)] }));
    await holdsOnly(result, 'not_from_pinned');
    expect(reasons(result)).toEqual(['answer:pin_conflict', 'certificate:not_current_key']);
  });

  it('accepts a repin another writer already made, and passes on other failures', async () => {
    await merge(directory(A));
    vi.spyOn(store, 'repin').mockRejectedValueOnce(new Error('disk'));
    const served = directory(B, { rotations: [rotation(A, B)] });
    await expect(merge(served)).rejects.toThrow('disk');
    before('repin', moveTo(B));
    expect((await merge(served)).recipient).toBeDefined();
  });

  it('sees a rotation, revocation or cross_sign that lands during the merge', async () => {
    before('pin', () => ingest({ kind: 'umk_rotation', ...rotation(A, B) }));
    await holdsOnly(await merge(directory(A)), 'presented_mismatch');
    await store.wipeUser();
    await store.pin('own', { ...me, umkPub: own.umk.publicKey });
    before('pin', () => ingest(crossSign(own, C)));
    await holdsOnly(await merge(directory(A)), 'unverified_key');
    before('addRevocation', () => ingest({ kind: 'device_revocation', ...revocation(A, 1) }));
    const omitted = await merge(directory(A, { revocations: [revocation(A, 5)] }));
    expect(codes(omitted)).toContain('W2');
    await store.wipeUser();
    await store.pin('own', { ...me, umkPub: own.umk.publicKey });
    await ingest(crossSign(own, A));
    before('pin', () => store.addEvidence(copyOf(contact(C))));
    await holdsOnly(await merge(directory(A)), 'unverified_key');
  });

  it('sees a rotation that lands while the evidence is decrypted', async () => {
    await ingest(crossSign(own, A));
    let opened = 0;
    const open = async (copy: RecordEnvelope) => {
      if (++opened === 2) await ingest({ kind: 'umk_rotation', ...rotation(A, B) });
      return openEvidence(copy);
    };
    const context = { ownUser: me, heldCerts, openEvidence: open };
    await holdsOnly(await mergeDirectory(store, context, bob, directory(A)), 'presented_mismatch');
  });

  it('admits each revocation only under the key then held', async () => {
    await merge(directory(A));
    before('addRevocation', moveTo(C));
    const served = { revocations: [revocation(A, 5), revocation(A, 4)], devices: [cert(A)] };
    const result = await merge(directory(A, served));
    await holdsOnly(result, 'no_valid_rotation');
    expect(reasons(result)).toEqual(['revocation:not_current_key', 'certificate:not_current_key']);
    expect(cutoffOf(result)).toBe(5);
  });

  it('throws without an own pin', async () => {
    await store.wipeUser();
    await expect(merge(directory(A))).rejects.toThrow('pin_mismatch');
    await expect(ingest()).rejects.toThrow('pin_mismatch');
  });
});

describe('ingestPersonal', () => {
  it('pins a contact once and reports a different key', async () => {
    await expect(ingest(contact(A))).resolves.toEqual({ rejected: [] });
    expect(reasons(await ingest(contact(B)))).toEqual(['contact:pin_conflict']);
    expect(await pinOf()).toEqual(A.umk.publicKey);
    expect(reasons(await ingest(contact(B, me)))).toEqual(['contact:own_user']);
    const loose = { ...bob, serverName: 'a.example:443' };
    expect(reasons(await ingest(contact(B, loose)))).toEqual(['contact:malformed']);
  });

  it('ignores other kinds and rejects malformed trust payloads', async () => {
    const result = await ingest({ kind: 'category' }, null, { kind: 'contact' });
    expect(result.rejected).toEqual([{ kind: 'payload', index: 2, reason: 'malformed' }]);
  });

  it('holds a revocation only seen here against the directory', async () => {
    await merge(directory(A, { devices: [cert(A)] }));
    await ingest({ kind: 'device_revocation', ...revocation(A, 5) });
    const result = await merge(directory(A, { devices: [cert(A)] }));
    expect(codes(result)).toContain('W2');
    expect(cutoffOf(result)).toBe(5);
  });

  it('reports a revocation it cannot admit', async () => {
    const signed = { kind: 'device_revocation', ...revocation(A, 5) };
    expect(reasons(await ingest(signed))).toEqual(['revocation:no_pin']);
    const forged = { kind: 'device_revocation', ...revocation(C, 0) };
    expect(reasons(await ingest(contact(A), forged))).toEqual(['revocation:not_current_key']);
    expect((await store.signed()).revocations).toEqual([]);
  });

  it('judges rotations before revocations of the same batch', async () => {
    const result = await ingest({ kind: 'device_revocation', ...revocation(A, 0) }, contact(A), {
      kind: 'umk_rotation',
      ...rotation(A, B),
    });
    expect(reasons(result)).toEqual(['revocation:replaced_key']);
    expect((await store.signed()).rotations).toHaveLength(1);
  });

  it('keeps an admitted revocation when its record is ingested again', async () => {
    const signed = { kind: 'device_revocation', ...revocation(A, 5) };
    await ingest(contact(A), signed);
    const again = await ingest(signed, { kind: 'umk_rotation', ...rotation(A, B) });
    expect(again.rejected).toEqual([]);
    expect((await store.signed()).revocations).toHaveLength(1);
  });

  it('refuses a rotation or cross_sign that does not verify', async () => {
    const forged = { ...rotation(A, B), signatures: rotation(A, C).signatures };
    const result = await ingest({ kind: 'umk_rotation', ...forged }, crossSign(C, A));
    expect(reasons(result)).toEqual(['rotation:bad_signature', 'cross_sign:not_current_key']);
    const held = await store.signed();
    expect([held.rotations, held.evidence]).toEqual([[], []]);
  });
});

describe('contact records', () => {
  const recipientOf = async (keys: UserKeys, rotations: unknown[] = []) =>
    (await merge(directory(keys, { rotations }))).recipient?.uekPub;
  const expectBlocked = async (keys: UserKeys) => {
    const result = await merge(directory(keys));
    expect(blockedBy(result)).toEqual(['unverified_key']);
    expect(result.recipient).toBeUndefined();
  };
  const repinTo = (from: UserKeys, to: UserKeys) =>
    store.repin('contact', from.umk.publicKey, { ...bob, umkPub: to.umk.publicKey });
  const verifiedA = async () => {
    await write(contact(A), 1);
    await ingest(crossSign(own, A));
  };

  it.each(['contact', 'cross_sign'])('stops sealing to verified A, %s first', async (first) => {
    await verifiedA();
    const arrivals = [() => write(contact(B), 2), () => ingest(crossSign(own, B))];
    if (first === 'cross_sign') arrivals.reverse();
    for (const arrive of arrivals) await arrive();
    await expectBlocked(A);
    // A restart has the store alone, and a replayed old copy changes nothing.
    heldCerts = [];
    await write(contact(A), 1);
    await expectBlocked(A);
    await repinTo(A, B);
    const result = await merge(directory(B));
    expect(codes(result)).toEqual([]);
    expect(result.recipient?.uekPub).toEqual(B.uek.publicKey);
  });

  it.each([true, false])('keeps A blocked by a later unverified key (v2 %s)', async (seen) => {
    await verifiedA();
    if (seen) await write(contact(B), 2);
    await ingest(crossSign(own, B));
    await write(contact(C), 3);
    await expectBlocked(A);
  });

  it('blocks on an unrelated recorded key until every record is rewritten', async () => {
    await verifiedA();
    const other = { recordId: uuid(801) };
    await write(contact(C), 1, other);
    await expectBlocked(A);
    await write(contact(A), 2);
    await expectBlocked(A);
    await write(contact(A), 2, other);
    expect(await recipientOf(A)).toEqual(A.uek.publicKey);
  });

  it('accepts one rotation from the recorded key, not two', async () => {
    await verifiedA();
    const [D, chain] = [generateUserKeys(), [rotation(A, B), rotation(B, C)]];
    await ingest({ kind: 'umk_rotation', ...rotation(C, D) });
    expect(await recipientOf(B, chain.slice(0, 1))).toEqual(B.uek.publicKey);
    const result = await merge(directory(C, { rotations: chain.slice(1) }));
    expect(blockedBy(result)).toEqual(['unverified_key']);
  });

  it('changes nothing while no key is verified', async () => {
    await write(contact(A), 1);
    await write(contact(C), 2);
    expect(await recipientOf(A)).toEqual(A.uek.publicKey);
  });

  it('does not pin an unverified successor of a verified key', async () => {
    await ingest(crossSign(own, A), { kind: 'umk_rotation', ...rotation(A, B) });
    await expectBlocked(B);
    expect(await pinOf()).toBeUndefined();
  });

  it.each([true, false])('settles equal versions by the author (%s)', async (lowerFirst) => {
    await verifiedA();
    await ingest(crossSign(own, B));
    const copies = [
      () => write(contact(B), 2, { authorDeviceId: DEVICE }),
      () => write(contact(C), 2, { authorDeviceId: OTHER }),
    ];
    if (!lowerFirst) copies.reverse();
    for (const arrive of copies) await arrive();
    await repinTo(A, B);
    expect(await recipientOf(B)).toEqual(B.uek.publicKey);
  });

  it.each([true, false])('counts both of two copies nothing tells apart (%s)', async (cFirst) => {
    await verifiedA();
    for (const keys of cFirst ? [C, A] : [A, C]) await write(contact(keys), 2);
    await expectBlocked(A);
  });

  it('judges the winner of a record before the user it names', async () => {
    await verifiedA();
    await write(contact(C), 2);
    await write(contact(C, { ...bob, userId: 'u_carol' }), 3);
    expect(await recipientOf(A)).toEqual(A.uek.publicKey);
  });

  it('skips a copy that no longer opens', async () => {
    await verifiedA();
    await write(contact(C), 2);
    records[records.length - 1] = undefined;
    expect(await recipientOf(A)).toEqual(A.uek.publicKey);
  });

  it('ignores a record naming the own user', async () => {
    await ingest(crossSign(own, own, me));
    await store.addEvidence(copyOf(contact(C, me)));
    expect((await merge(directory(own, {}, me), me)).recipient).toBeDefined();
  });
});

it('rejects a signed mismatched live and history certificate without W8', async () => {
  const honest = cert(own, DEVICE, me);
  const dskPub = ownDevices[0].dskPub;
  const bad = { ...honest.object, deviceId: deriveDeviceId(bob, dskPub), dskPub };
  const sig = signObject(deviceCertCodec, bad, own.umk.secretKey);
  const revocation = {
    ...me,
    deviceId: bad.deviceId,
    reason: 'retired' as const,
    revokedAt: 1,
    cutoffs: [],
  };
  const history = { cert: bad, revocation };
  const wire = { ...bad, dskPub: b64(dskPub) };
  const result = await merge(
    directory(
      own,
      {
        devices: [{ object: wire, signature: b64(sig) }, honest],
        histories: [
          {
            object: { cert: wire, revocation },
            signature: b64(signObject(deviceHistoryCodec, history, own.umk.secretKey)),
          },
        ],
      },
      me,
    ),
    me,
  );
  expect(result.rejected).toEqual([
    { kind: 'certificate', index: 0, reason: 'device_id_mismatch' },
    { kind: 'certificate', index: 0, reason: 'device_id_mismatch' },
  ]);
  expect(result.certs.map((c) => c.cert.deviceId)).toEqual([honest.object.deviceId]);
  expect(result.warnings).toEqual([{ code: 'W8', deviceId: honest.object.deviceId, at: 1 }]);
  heldCerts = [{ cert: bad, certSig: sig, umkPub: own.umk.publicKey }];
  await expect(merge(directory(own, {}, me), me)).rejects.toMatchObject({ code: 'invalid' });
});
