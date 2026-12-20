import { describe, expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { publicKeyFromJwk } from '../../src/v2/device-keystore.js';
import { lp, text, uint } from '../../src/v2/encoding.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../src/v2/identity.js';
import { assessSpace, type HeldEntry } from '../../src/v2/integrity.js';
import * as rec from '../../src/v2/records.js';
import { MemoryKeyStore } from '../../src/v2/testing/memory-keystore.js';

const DEVICE = '01890a5d-ac96-774b-bcce-b302099a00a1';
const rid = (n: number) => `01890a5d-ac96-774b-bcce-b302099a010${String(n)}`;
const user = { userId: 'u_abc234', serverName: 'example.com' };
const umk = generateUserKeys().umk;
const store = new MemoryKeyStore();
const dskPub = publicKeyFromJwk(await store.generateSigningKey());
const level = 'software' as const;
const cert = { ...user, deviceId: DEVICE, dskPub, securityLevel: level, createdAt: 1 };
const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
const authorCtx = { cert, certSig: signObject(deviceCertCodec, cert, umk.secretKey), author };
const ek = randomBytes(32);
const ctx: rec.VerifyRecordContext = { ...authorCtx, canWrite: () => true, keys: [ek] };
const inner = { payload: { n: 1 }, deleted: false, seen: {}, keyringHead: null };
const base = { spaceId: rid(0), epoch: 1, schemaVersion: 1, authorDeviceId: DEVICE, version: 1 };
const header = (devSeq: number, prevHash: Uint8Array = rec.GENESIS_PREV_HASH) =>
  ({ ...base, recordId: rid(devSeq), devSeq, prevHash }) satisfies rec.RecordHeader;

// A record as a newer app would write it: a valid signature over a format this code cannot read.
async function signedAt(format: number, h: rec.RecordHeader): Promise<rec.RecordEnvelope> {
  const [nonce, ciphertext] = [randomBytes(24), randomBytes(272)];
  const signed = rec.recordSigningInput(format, rec.recordAad(h), nonce, ciphertext);
  return { ...h, format, nonce, ciphertext, signature: await store.sign(signed) };
}

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof rec.RecordError) return e.code;
    throw e;
  }
  return 'ok';
};
const hashOf = (l: rec.ChainLink) => rec.recordHash(l, l.nonce, l.ciphertextHash);

const record = await rec.encryptRecord(header(1), inner, ek, store);
const newer = await signedAt(2, header(1));
const INVALID_FORMATS = [0, 1.5, 32_768, -1, Number.NaN];

describe('RECORD_FORMAT, encryptRecord and recordSigningInput', () => {
  it('writes format 1 whatever the header object carries', async () => {
    expect([rec.RECORD_FORMAT, record.format]).toEqual([1, 1]);
    const carried = { ...header(1), format: 9 } as rec.RecordHeader;
    expect((await rec.encryptRecord(carried, inner, ek, store)).format).toBe(1);
  });

  it('puts format as uint between the label and the AAD, and refuses one outside 1 … 32767', () => {
    const [aad, nonce, ct] = [rec.recordAad(header(1)), randomBytes(24), randomBytes(32)];
    const expected = lp(text('moneta:record:v2'), uint(7), aad, nonce, sha256(ct));
    expect(rec.recordSigningInput(7, aad, nonce, ct)).toEqual(expected);
    expect(code(() => rec.recordSigningInput(32_767, aad, nonce, ct))).toBe('ok');
    for (const f of INVALID_FORMATS)
      expect(code(() => rec.recordSigningInput(f, aad, nonce, ct))).toBe('malformed');
  });
});

describe('verifyRecord and format', () => {
  it('fails a record whose format the server changed with bad_signature', () => {
    expect(rec.verifyRecord(record, ctx)).toMatchObject({ status: 'verified', inner });
    expect(code(() => rec.verifyRecord({ ...record, format: 2 }, ctx))).toBe('bad_signature');
    expect(code(() => rec.verifyRecord({ ...newer, format: 1 }, ctx))).toBe('bad_signature');
  });

  it('holds a signed newer format without trying any key', () => {
    const held = { status: 'newer_format', format: 2 };
    expect(rec.verifyRecord(newer, ctx)).toEqual(held);
    expect(rec.verifyRecord(newer, { ...ctx, keys: [] })).toEqual(held);
  });

  it('checks signature, cert, author and write rights before format', () => {
    const otherCert = { ...cert, deviceId: rid(9) };
    const otherSig = signObject(deviceCertCodec, otherCert, umk.secretKey);
    const cases: [rec.RecordEnvelope, rec.VerifyRecordContext, string][] = [
      [{ ...newer, ciphertext: randomBytes(272) }, ctx, 'bad_signature'],
      [newer, { ...ctx, cert: otherCert, certSig: otherSig }, 'bad_device_cert'],
      [newer, { ...ctx, author: { ...author, trust: 'untrusted' } }, 'untrusted_author'],
      [newer, { ...ctx, canWrite: () => false }, 'no_write_rights'],
    ];
    for (const [r, c, expected] of cases) expect(code(() => rec.verifyRecord(r, c))).toBe(expected);
    for (const format of INVALID_FORMATS)
      expect(code(() => rec.verifyRecord({ ...record, format }, ctx))).toBe('malformed');
  });
});

describe('verifyStub and format', () => {
  it('accepts any valid format, fails a changed one and refuses an invalid one', () => {
    expect(rec.verifyStub(rec.stubOf(newer), authorCtx).format).toBe(2);
    const stub = rec.stubOf(record);
    expect(rec.verifyStub(stub, authorCtx).format).toBe(1);
    expect(code(() => rec.verifyStub({ ...stub, format: 2 }, authorCtx))).toBe('bad_signature');
    for (const format of INVALID_FORMATS)
      expect(code(() => rec.verifyStub({ ...stub, format }, authorCtx))).toBe('malformed');
  });
});

describe('recordHash, recordAad and chain helpers', () => {
  const link = rec.chainLinkOf(record);

  it('binds format in recordHash and keyringHeadOf but not in recordAad', () => {
    const relinked = { ...link, format: 2 };
    expect(hashOf(relinked)).not.toEqual(hashOf(link));
    expect(rec.recordAad(relinked)).toEqual(rec.recordAad(link));
    expect(rec.keyringHeadOf(relinked).hash).not.toBe(rec.keyringHeadOf(link).hash);
    for (const format of INVALID_FORMATS)
      expect(code(() => hashOf({ ...link, format }))).toBe('malformed');
  });

  it('chainLinkOf and stubOf carry format; checkChainLink follows it', () => {
    expect([rec.chainLinkOf(newer).format, rec.stubOf(newer).format]).toEqual([2, 2]);
    const next = header(2, hashOf(rec.chainLinkOf(newer)));
    const check = (format: number) =>
      code(() => {
        rec.checkChainLink({ ...rec.chainLinkOf(newer), format }, next);
      });
    expect([check(2), check(1)]).toEqual(['ok', 'equivocation']);
  });
});

describe('assessSpace with a newer-format record', () => {
  it('counts it as a held entry without inner', async () => {
    const prev = (r: rec.RecordEnvelope) => hashOf(rec.chainLinkOf(r));
    const second = await signedAt(2, header(2, prev(record)));
    const third = await rec.encryptRecord(header(3, prev(second)), inner, ek, store);
    const entries = [record, second, third].map((r): HeldEntry => {
      const reading = rec.verifyRecord(r, ctx);
      const link = rec.chainLinkOf(r);
      return reading.status === 'verified'
        ? { link, stub: false, inner: reading.inner }
        : { link, stub: false };
    });
    expect(entries.map((e) => e.inner === undefined)).toEqual([false, true, false]);
    const integrity = assessSpace(entries);
    expect(integrity).toMatchObject({ complete: true, missing: [], inflated: [] });
    expect(integrity.equivocating).toEqual([]);
    const [a, b, c] = entries as [HeldEntry, HeldEntry, HeldEntry];
    const flipped = { ...b, link: { ...b.link, format: 1 } };
    expect(assessSpace([a, flipped, c]).equivocating).toEqual([DEVICE]);
  });
});
