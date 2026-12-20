import { describe, expect, it } from 'vitest';
import { randomBytes } from '@noble/hashes/utils.js';
import { seal } from '../../../src/v2/aead.js';
import { publicKeyFromJwk } from '../../../src/v2/device-keystore.js';
import { pad, text } from '../../../src/v2/encoding.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../../src/v2/identity.js';
import { assessSpace, type HeldEntry } from '../../../src/v2/integrity.js';
import * as rec from '../../../src/v2/records.js';
import { MemoryKeyStore } from '../../../src/v2/testing/memory-keystore.js';

const DEVICE = '01890a5d-ac96-774b-bcce-b30200000fa1';
const alice = { userId: 'u_alice', serverName: 'example.com' };
const umk = generateUserKeys().umk;
const store = new MemoryKeyStore();
const dskPub = publicKeyFromJwk(await store.generateSigningKey());
const level = 'software' as const;
const cert = { ...alice, deviceId: DEVICE, dskPub, securityLevel: level, createdAt: 1 };
const author = { ...alice, umkPub: umk.publicKey, trust: 'pinned' as const };
const authorCtx = { cert, certSig: signObject(deviceCertCodec, cert, umk.secretKey), author };
const ek = randomBytes(32);
const base = { spaceId: '01890a5d-ac96-774b-bcce-b30200000f01', epoch: 1, schemaVersion: 1 };
const record = {
  ...base,
  recordId: '01890a5d-ac96-774b-bcce-b30200000f02',
  authorDeviceId: DEVICE,
};

// Alice's device writes every version of one record in its hash chain; `newerApp` stands for an
// app version whose record format this code does not know.
let last: rec.ChainLink | undefined;
async function write(version: number, newerApp = false): Promise<rec.RecordEnvelope> {
  const prevHash = last
    ? rec.recordHash(last, last.nonce, last.ciphertextHash)
    : rec.GENESIS_PREV_HASH;
  const header = { ...record, version, devSeq: (last?.devSeq ?? 0) + 1, prevHash };
  const inner = { payload: { version }, deleted: false, seen: {}, keyringHead: null };
  let envelope = await rec.encryptRecord(header, inner, ek, store);
  if (newerApp) {
    const aad = rec.recordAad(header);
    const { nonce, ciphertext } = seal(ek, pad(text(`v2-layout:${JSON.stringify(inner)}`)), aad);
    const signature = await store.sign(rec.recordSigningInput(2, aad, nonce, ciphertext));
    envelope = { ...header, format: 2, nonce, ciphertext, signature };
  }
  last = rec.chainLinkOf(envelope);
  return envelope;
}

// Bob runs this code: it reads format 1 only.
const held: HeldEntry[] = [];
let heldVersion: number | undefined;
function receive(envelope: rec.RecordEnvelope): rec.RecordReading {
  const reading = rec.verifyRecord(envelope, { ...authorCtx, canWrite: () => true, keys: [ek] });
  rec.checkRollback(heldVersion, envelope.version);
  heldVersion = envelope.version;
  const link = rec.chainLinkOf(envelope);
  held.push(
    reading.status === 'verified'
      ? { link, stub: false, inner: reading.inner }
      : { link, stub: false },
  );
  return reading;
}

describe('e2e: an old reader meets a newer record format', () => {
  it('holds a format-2 version for accounting, then accepts a later format-1 version', async () => {
    const v1 = { status: 'verified', inner: { payload: { version: 1 } } };
    expect(receive(await write(1))).toMatchObject(v1);

    const v2 = await write(2, true);
    expect(receive(v2)).toEqual({ status: 'newer_format', format: 2 });
    expect(held.map((e) => e.inner === undefined)).toEqual([false, true]);
    expect(assessSpace(held)).toMatchObject({ complete: true, missing: [], equivocating: [] });
    const flipped = { ...rec.stubOf(v2), format: 1 };
    expect(() => rec.verifyStub(flipped, authorCtx)).toThrow(/bad_signature/);

    // A rolled-back app writes version 3 at format 1: accepted, ordered by version (decision B).
    const v3 = { status: 'verified', inner: { payload: { version: 3 } } };
    expect(receive(await write(3))).toMatchObject(v3);
    expect(assessSpace(held)).toMatchObject({ complete: true, equivocating: [] });
  });
});
