import { describe, expect, it } from 'vitest';
import { randomBytes } from '@noble/hashes/utils.js';
import { publicKeyFromJwk } from '../../../src/v2/device-keystore.js';
import {
  deviceCertCodec,
  generateUserKeys,
  signObject,
  type DeviceCert,
} from '../../../src/v2/identity.js';
import {
  checkRollback,
  encryptRecord,
  recordAad,
  RecordError,
  recordSigningInput,
  verifyRecord,
  type RecordEnvelope,
  type RecordHeader,
  type RecordInner,
  type UmkTrust,
} from '../../../src/v2/records.js';
import { MemoryKeyStore } from '../../../src/v2/testing/memory-keystore.js';

const SERVER = 'example.com';
const SPACE = '01890a5d-ac96-774b-bcce-b30200000000';

async function enrol(userId: string, deviceId: string) {
  const keys = generateUserKeys();
  const store = new MemoryKeyStore();
  const cert: DeviceCert = {
    userId,
    serverName: SERVER,
    deviceId,
    dskPub: publicKeyFromJwk(await store.generateSigningKey()),
    securityLevel: store.securityLevel(),
    createdAt: 1_765_800_000_000,
  };
  return {
    userId,
    keys,
    store,
    cert,
    certSig: signObject(deviceCertCodec, cert, keys.umk.secretKey),
  };
}

type Member = Awaited<ReturnType<typeof enrol>>;

const alice = await enrol('u_alice', '01890a5d-ac96-774b-bcce-b302000000a1');
const bob = await enrol('u_bob', '01890a5d-ac96-774b-bcce-b302000000b1');
const mallory = await enrol('u_mallory', '01890a5d-ac96-774b-bcce-b302000000c1');
const writers = new Set([alice.userId, bob.userId]);
const ek = randomBytes(32);

function header(author: Member, recordId: string, version: number, devSeq: number): RecordHeader {
  const h = { spaceId: SPACE, epoch: 1, schemaVersion: 1, authorDeviceId: author.cert.deviceId };
  const prevHash = new Uint8Array(32).fill(devSeq === 1 ? 0 : devSeq);
  return { ...h, recordId, version, devSeq, prevHash };
}

const inner = (payload: unknown, deleted = false): RecordInner => ({
  payload,
  deleted,
  seen: {},
  keyringHead: null,
});

// Bob's view: the author's cert as served, and the UMK Bob pinned for that user.
function readAs(
  record: RecordEnvelope,
  author: Member,
  trust: UmkTrust = 'pinned',
  served = author,
) {
  const reading = verifyRecord(record, {
    cert: served.cert,
    certSig: served.certSig,
    author: { userId: author.userId, serverName: SERVER, umkPub: author.keys.umk.publicKey, trust },
    canWrite: (user, epoch) => epoch === 1 && writers.has(user.userId),
    keys: [ek],
  });
  if (reading.status !== 'verified') throw new Error(`not opened: ${reading.status}`);
  return reading;
}

const rejects = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof RecordError) return e.code;
    throw e;
  }
  return 'accepted';
};

const R1 = '01890a5d-ac96-774b-bcce-b30200000001';
const R2 = '01890a5d-ac96-774b-bcce-b30200000002';
const r1v1 = await encryptRecord(
  header(alice, R1, 1, 1),
  inner({ amount: 50_000 }),
  ek,
  alice.store,
);
const r2v1 = await encryptRecord(
  header(alice, R2, 1, 2),
  inner({ amount: 9_000 }),
  ek,
  alice.store,
);
const r1v2 = await encryptRecord(header(alice, R1, 2, 3), inner(null, true), ek, alice.store);

describe('signed records end to end', () => {
  it('identity → device cert → seal + sign → verify chain → open', () => {
    expect(readAs(r1v1, alice).inner.payload).toEqual({ amount: 50_000 });
    expect(readAs(r2v1, alice, 'verified').inner.payload).toEqual({ amount: 9_000 });
    expect(readAs(r1v2, alice).inner).toMatchObject({ deleted: true, payload: null });
  });

  it('rejects a forged author', async () => {
    // Mallory signs with her own device but claims Alice's device id.
    const forged = await encryptRecord(
      header(alice, R1, 3, 4),
      inner({ amount: 1 }),
      ek,
      mallory.store,
    );
    expect(rejects(() => readAs(forged, alice))).toBe('bad_signature');
    // The server serves Mallory's cert for Alice's record: it does not chain to Alice's UMK.
    const asMallory = await encryptRecord(header(mallory, R1, 3, 1), inner({}), ek, mallory.store);
    expect(rejects(() => readAs(asMallory, alice, 'pinned', mallory))).toBe('bad_device_cert');
    // A valid chain to a UMK nobody pinned or verified, or a non-member, is still rejected.
    expect(rejects(() => readAs(asMallory, mallory, 'untrusted'))).toBe('untrusted_author');
    expect(rejects(() => readAs(asMallory, mallory))).toBe('no_write_rights');
  });

  it('rejects ciphertext swapped between records', async () => {
    const swapped = { ...r1v1, nonce: r2v1.nonce, ciphertext: r2v1.ciphertext };
    expect(rejects(() => readAs(swapped, alice))).toBe('bad_signature');
    // A member re-signs Alice's ciphertext under another record id: only the AAD catches it.
    const h = header(bob, R1, 1, 1);
    const resigned = await encryptRecord(h, inner({}), ek, bob.store);
    const replay = { ...resigned, nonce: r2v1.nonce, ciphertext: r2v1.ciphertext };
    replay.signature = await bob.store.sign(
      recordSigningInput(1, recordAad(h), replay.nonce, replay.ciphertext),
    );
    expect(rejects(() => readAs(replay, bob))).toBe('bad_ciphertext');
  });

  it('rejects a record whose AAD fields the server changed', () => {
    const changes: Partial<RecordHeader>[] = [
      { spaceId: '01890a5d-ac96-774b-bcce-b30200000009' },
      { recordId: R2 },
      { epoch: 2 },
      { schemaVersion: 2 },
      { version: 5 },
      { devSeq: 9 },
      { devSeq: 9, prevHash: new Uint8Array(32).fill(9) },
    ];
    for (const change of changes)
      expect(rejects(() => readAs({ ...r1v1, ...change }, alice))).toBe('bad_signature');
  });

  it('rejects a rolled-back version', () => {
    // Both copies verify on their own; only the held version stops the server rolling back.
    readAs(r1v2, alice);
    readAs(r1v1, alice);
    const guard = (incoming: RecordEnvelope) =>
      rejects(() => {
        checkRollback(r1v2.version, incoming.version);
      });
    expect(guard(r1v1)).toBe('rollback');
    expect(guard(r1v2)).toBe('accepted');
  });
});
