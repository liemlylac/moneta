import { fixtureDevice } from '../support/device-id.js';
import {
  crossSignCodec,
  deviceCertCodec,
  deviceRevocationCodec,
  encryptRecord,
  generateSpaceKey,
  generateUserKeys,
  rotateCompromised,
  signObject,
  uekBindingCodec,
  verifyRecord,
} from '@moneta/crypto';
import type { RecordEnvelope, SecurityLevel, SignedRevocation, UserKeys } from '@moneta/crypto';
import { expect, it } from 'vitest';
import { MemoryTrustStore } from '../../src/local/trust-store.js';
import { ingestPersonal, mergeDirectory } from '../../src/sync/directory.js';
import type { AdmittedCert } from '../../src/sync/directory.js';

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a000${String(n)}`;

it('carries a personal-space revocation through a restart and a compromise rotation', async () => {
  const me = { userId: 'u_me', serverName: 'a.example' };
  const bob = { userId: 'u_bob', serverName: 'b.example' };
  const spaceId = id(0);
  const own = generateUserKeys();
  const bobKeys = generateUserKeys();
  const { store: keyStore, dskPub, deviceId } = await fixtureDevice(me);
  const device = { securityLevel: 'software' as SecurityLevel, dskPub, createdAt: 1 };
  const cert = { ...me, deviceId, ...device };
  const bobDevices = await Promise.all([fixtureDevice(bob), fixtureDevice(bob)]);
  const bobCerts = bobDevices.map(({ deviceId, dskPub }) => ({
    ...bob,
    ...device,
    deviceId,
    dskPub,
  }));
  const lost = bobCerts[1]!.deviceId;
  const store = new MemoryTrustStore();
  await store.pin('own', { ...me, umkPub: own.umk.publicKey });

  // Own device writes a personal record; only its encrypted copy is stored.
  const spaceKey = generateSpaceKey();
  const openEvidence = async (copy: RecordEnvelope) => {
    const opened = verifyRecord(copy, {
      cert,
      certSig: signObject(deviceCertCodec, cert, own.umk.secretKey),
      revocation: { user: me, devices: new Map() },
      author: { ...me, umkPub: own.umk.publicKey, trust: 'pinned' },
      canWrite: () => true,
      keys: [spaceKey],
    });
    if (opened.status !== 'verified') throw new Error(opened.status);
    return opened.inner.payload;
  };
  const personal = async (payload: Record<string, unknown>, version = 1) => {
    const header = { spaceId, recordId: id(9), authorDeviceId: deviceId, epoch: 0, version };
    const copy = await encryptRecord(
      { ...header, schemaVersion: 1, devSeq: 1, prevHash: new Uint8Array(32) },
      { deleted: false, payload, seen: {}, keyringHead: null },
      spaceKey,
      keyStore,
    );
    return { copy, payload: await openEvidence(copy) };
  };

  // The peer is the server: it answers with whatever it is told to.
  let keys: UserKeys = bobKeys;
  let certs = bobCerts.map((c) => ({
    object: { ...c, dskPub: b64(c.dskPub) },
    signature: b64(signObject(deviceCertCodec, c, bobKeys.umk.secretKey)),
  }));
  let revocations: object[] = [];
  let rotations: object[] = [];
  const peer = () => {
    const uekPub = keys.uek.publicKey;
    const signature = signObject(uekBindingCodec, { ...bob, uekPub }, keys.umk.secretKey);
    return {
      ...bob,
      umkPub: b64(keys.umk.publicKey),
      uekBinding: { object: { ...bob, uekPub: b64(uekPub) }, signature: b64(signature) },
      devices: certs,
      revocations,
      rotations,
    };
  };
  let heldCerts: AdmittedCert[] = [];
  const fetchBob = async () => {
    const context = { ownUser: me, heldCerts, openEvidence };
    const result = await mergeDirectory(store, context, bob, peer());
    heldCerts = result.certs;
    return result;
  };
  const codes = async () => (await fetchBob()).warnings.map((w) => w.code);

  expect(await codes()).toEqual(['W11']);
  const object = { ...bob, umkPub: bobKeys.umk.publicKey };
  const crossSign = await personal({
    kind: 'cross_sign',
    object: { ...bob, umkPub: b64(object.umkPub) },
    signature: b64(signObject(crossSignCodec, object, own.umk.secretKey)),
  });
  const revocation: SignedRevocation['revocation'] = {
    ...bob,
    ...{ deviceId: lost, reason: 'compromised', revokedAt: 1 },
    cutoffs: [{ spaceId, devSeq: 3 }],
  };
  const revoked = {
    object: revocation,
    signature: b64(signObject(deviceRevocationCodec, revocation, bobKeys.umk.secretKey)),
  };
  const learned = await personal({ kind: 'device_revocation', ...revoked });
  expect((await ingestPersonal(store, me, [crossSign, learned])).rejected).toEqual([]);

  // The server hides the revocation it was never seen to serve.
  expect(await codes()).toEqual(['W2']);
  revocations = [revoked];
  expect(await codes()).toEqual([]);

  const rotated = rotateCompromised(
    { ...bob, umkPub: bobKeys.umk.publicKey },
    bobKeys,
    lost,
    bobCerts.slice(0, 1),
  );
  keys = rotated.keys;
  certs = rotated.deviceCerts.map(({ cert: c, certSig }) => ({
    object: { ...c, dskPub: b64(c.dskPub) },
    signature: b64(certSig),
  }));
  const { rotation, oldSig, newSig } = rotated.signedRotation;
  rotations = [
    {
      object: {
        ...bob,
        oldUmkPub: b64(rotation.oldUmkPub),
        newUmkPub: b64(rotation.newUmkPub),
        newUekPub: b64(rotation.newUekPub),
      },
      signatures: { old: b64(oldSig), new: b64(newSig) },
    },
  ];
  const after = await fetchBob();
  expect(after.warnings.map((w) => w.code)).toEqual(['W1', 'W11']);
  expect(after.recipient?.uekPub).toEqual(rotated.keys.uek.publicKey);
  expect(after.revocations.devices.get(lost)?.cutoffs.get(spaceId)).toBe(3);
  expect(after.certs).toHaveLength(2);

  revocations = [];
  const omitted = await fetchBob();
  expect(omitted.warnings.map((w) => w.code)).toEqual(['W2', 'W11']);
  expect(omitted.recipient).toBeUndefined();
  revocations = [revoked];
  const umkPub = b64(generateUserKeys().umk.publicKey);
  const contact = { kind: 'contact', ...bob, umkPub, verified: false, pinnedAt: 1 };
  await ingestPersonal(store, me, [await personal(contact, 2)]);
  const stale = await fetchBob();
  expect(stale.warnings.map((w) => w.code)).toEqual(['W1b', 'W11']);
  expect(stale.recipient).toBeUndefined();
});
