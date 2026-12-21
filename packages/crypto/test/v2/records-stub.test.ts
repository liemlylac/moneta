import { describe, expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { seal } from '../../src/v2/aead.js';
import { publicKeyFromJwk } from '../../src/v2/device-keystore.js';
import { base64url } from '../../src/v2/dpop.js';
import { pad, text } from '../../src/v2/encoding.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../src/v2/identity.js';
import * as integrity from '../../src/v2/integrity.js';
import * as rec from '../../src/v2/records.js';
import {
  buildRevocationIndex,
  deviceRevocationCodec,
  RevocationError,
} from '../../src/v2/revocation.js';
import { MemoryKeyStore } from '../../src/v2/testing/memory-keystore.js';

const SPACE = '01890a5d-ac96-774b-bcce-b302099a0001';
const R = '01890a5d-ac96-774b-bcce-b302099a0002';
const A = '01890a5d-ac96-774b-bcce-b302099a00a1';
const B = '01890a5d-ac96-774b-bcce-b302099a00b1';
const user = { userId: 'u_abc234', serverName: 'example.com' };
const umk = generateUserKeys().umk;
const store = new MemoryKeyStore();
const dskPub = publicKeyFromJwk(await store.generateSigningKey());
const cert = { ...user, deviceId: A, dskPub, securityLevel: 'software' as const, createdAt: 1 };
const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
const authorCtx = { cert, certSig: signObject(deviceCertCodec, cert, umk.secretKey), author };
const ek = randomBytes(32);
const ids = { spaceId: SPACE, recordId: R, authorDeviceId: A, prevHash: randomBytes(32) };
const header = { ...ids, epoch: 3, schemaVersion: 1, version: 2, devSeq: 7 };
const inner = { payload: 1, deleted: false, seen: {}, keyringHead: null };
const record = await rec.encryptRecord(header, inner, ek, store);
const ctx = { ...authorCtx, canWrite: () => true, keys: [ek] };

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof rec.RecordError) return e.code;
    throw e;
  }
  return 'ok';
};

describe('keyringHead (H2)', () => {
  const valid = rec.keyringHeadOf(rec.chainLinkOf(record));

  it('keyringHeadOf names the record_hash in base64url and round-trips', async () => {
    const link = rec.chainLinkOf(record);
    const hash = base64url(rec.recordHash(link, link.nonce, link.ciphertextHash));
    expect(valid).toEqual({ recordId: R, version: 2, hash });
    const referrer = await rec.encryptRecord(header, { ...inner, keyringHead: valid }, ek, store);
    expect(rec.verifyRecord(referrer, ctx)).toMatchObject({ inner: { keyringHead: valid } });
  });

  it('verifyRecord rejects a signed record with an invalid keyringHead', async () => {
    const aad = rec.recordAad(header);
    const verify = async (keyringHead: unknown) => {
      const plain = pad(text(JSON.stringify({ ...inner, keyringHead })));
      const { nonce, ciphertext } = seal(ek, plain, aad);
      const signature = await store.sign(rec.recordSigningInput(1, aad, nonce, ciphertext));
      return code(() =>
        rec.verifyRecord({ ...header, format: 1, nonce, ciphertext, signature }, ctx),
      );
    };
    expect(await verify(valid)).toBe('ok');
    const bad = [
      { recordId: R, version: 2 },
      { ...valid, extra: 1 },
      { ...valid, hash: `${valid.hash}=` },
      { ...valid, hash: 'A'.repeat(42) },
      { ...valid, hash: 'A'.repeat(44) },
      { ...valid, hash: 'A'.repeat(42) + 'F' },
    ];
    for (const head of bad) expect(await verify(head)).toBe('bad_payload');
  });
});

describe('stubOf and verifyStub', () => {
  const stub = rec.stubOf(record);

  it('accepts the stub of a valid record, without its ciphertext or write rights', () => {
    expect('ciphertext' in stub).toBe(false);
    const { ciphertext, signature: _s, ...fields } = record;
    const expected = { ...fields, ciphertextHash: sha256(ciphertext) };
    expect(rec.verifyStub(stub, authorCtx)).toEqual(expected);
    const noRights = { ...authorCtx, canWrite: () => false, keys: [] };
    expect(code(() => rec.verifyStub(stub, noRights))).toBe('ok');
  });

  it('fails each check with its own error', () => {
    const otherCert = { ...cert, deviceId: B };
    const otherSig = signObject(deviceCertCodec, otherCert, umk.secretKey);
    const untrusted = { ...authorCtx.author, trust: 'untrusted' as const };
    const cases: [rec.StubEnvelope, rec.AuthorContext, string][] = [
      [{ ...stub, ciphertextHash: randomBytes(32) }, authorCtx, 'bad_signature'],
      [{ ...stub, devSeq: 8 }, authorCtx, 'bad_signature'],
      [{ ...stub, epoch: 4 }, authorCtx, 'bad_signature'],
      [{ ...stub, prevHash: new Uint8Array(32).fill(8) }, authorCtx, 'bad_signature'],
      [stub, { ...authorCtx, cert: otherCert, certSig: otherSig }, 'bad_device_cert'],
      [stub, { ...authorCtx, author: untrusted }, 'untrusted_author'],
      [{ ...stub, ciphertextHash: new Uint8Array(31) }, authorCtx, 'malformed'],
      [{ ...stub, nonce: new Uint8Array(12) }, authorCtx, 'malformed'],
      [{ ...stub, signature: stub.signature.subarray(1) }, authorCtx, 'malformed'],
      [{ ...stub, version: 0 }, authorCtx, 'malformed'],
    ];
    for (const [s, c, expected] of cases) expect(code(() => rec.verifyStub(s, c))).toBe(expected);
  });
});

describe('revocation cutoff in verifyRecord and verifyStub', () => {
  const revokedAt = (deviceId: string, devSeq: number, owner = user) => {
    const revocation = {
      ...owner,
      deviceId,
      reason: 'compromised' as const,
      revokedAt: 1,
      cutoffs: [{ spaceId: SPACE, devSeq }],
    };
    const signature = signObject(deviceRevocationCodec, revocation, umk.secretKey);
    return buildRevocationIndex(owner, [umk.publicKey], [{ revocation, signature }]).index;
  };
  const stub = rec.stubOf(record);
  const both = (revocation: ReturnType<typeof revokedAt>) => [
    code(() => rec.verifyStub(stub, { ...authorCtx, revocation })),
    code(() => rec.verifyRecord(record, { ...ctx, revocation })),
  ];

  it('accepts a stub and a record at the cutoff, rejects them at cutoff + 1', () => {
    expect(header.devSeq).toBe(7);
    expect(both(revokedAt(A, 7))).toEqual(['ok', 'ok']);
    expect(both(revokedAt(A, 6))).toEqual(['revoked_device', 'revoked_device']);
  });

  it('ignores the revocation of another device', () => {
    expect(both(revokedAt(B, 0))).toEqual(['ok', 'ok']);
  });

  it('checks the device cert before the cutoff', () => {
    const otherCert = { ...cert, deviceId: B };
    const certSig = signObject(deviceCertCodec, otherCert, umk.secretKey);
    const revocation = revokedAt(A, 0);
    const bad = { ...authorCtx, cert: otherCert, certSig, revocation };
    expect(code(() => rec.verifyStub(stub, bad))).toBe('bad_device_cert');
  });

  it('refuses a revocation index built for another user', () => {
    const revocation = revokedAt(A, 7, { userId: 'u_bob777', serverName: 'example.com' });
    expect(() => rec.verifyStub(stub, { ...authorCtx, revocation })).toThrow(
      new RevocationError('wrong_user'),
    );
  });
});

const held = (dev: string, devSeq: number, version: number, stub: boolean, recordId = R) => {
  const fill = new Uint8Array(32).fill(devSeq === 1 ? 0 : 1);
  const link = {
    ...header,
    recordId,
    authorDeviceId: dev,
    version,
    devSeq,
    prevHash: fill,
    format: 1,
  };
  const sealed = { nonce: randomBytes(24), ciphertextHash: randomBytes(32) };
  const opened = stub ? {} : { inner: { seen: {}, keyringHead: null } };
  return { link: { ...link, ...sealed }, stub, ...opened };
};
const ref = (dev: string, devSeq: number, version: number) =>
  ({ recordId: R, version, authorDeviceId: dev, devSeq }) as const;
type Case = [string, integrity.HeldEntry[], ReturnType<typeof ref>[], Record<string, number>?];

describe('inflatedVersions with floors', () => {
  it('accepts a version with no n − 1 only when its copy is at or below the floor', () => {
    const entries = [held(A, 5, 3, false)];
    expect(integrity.inflatedVersions(entries)).toEqual([{ recordId: R, version: 3 }]);
    expect(integrity.inflatedVersions(entries, { [A]: 5 })).toEqual([]);
    expect(integrity.inflatedVersions(entries, { [A]: 4 })).toEqual([{ recordId: R, version: 3 }]);
    expect(code(() => integrity.inflatedVersions(entries, { [A]: 0 }))).toBe('malformed');
  });

  it('judges each copy on its own and chains from any valid copy', () => {
    const entries = [held(A, 5, 3, false), held(B, 9, 3, false), held(B, 10, 4, false)];
    expect(integrity.inflatedVersions(entries, { [A]: 5 })).toEqual([]);
  });
});

describe('stubsOnTop', () => {
  const cases: Case[] = [
    ['a lone version-1 stub', [held(A, 1, 1, true)], [ref(A, 1, 1)]],
    ['an LWW loser stub', [held(A, 1, 1, false), held(A, 2, 2, false), held(B, 3, 2, true)], []],
    [
      'the winner stub over a loser row',
      [held(A, 1, 1, false), held(A, 2, 2, true), held(B, 3, 2, false)],
      [ref(A, 2, 2)],
    ],
    ['a stub under a later row', [held(A, 1, 1, true), held(A, 2, 2, false)], []],
    ['a copy held as stub and row', [held(A, 1, 1, true), held(A, 1, 1, false)], []],
    ['a stub at an inflated version', [held(A, 1, 1, false), held(A, 3, 3, true)], []],
    ['an invalid winner stub', [held(A, 9, 2, true), held(B, 3, 2, false)], [], { [B]: 3 }],
    ['a valid loser stub', [held(A, 9, 2, false), held(B, 3, 2, true)], [ref(B, 3, 2)], { [B]: 3 }],
  ];
  for (const [name, entries, expected, floors] of cases)
    it(name, () => {
      expect(integrity.stubsOnTop(entries, floors)).toEqual(expected);
    });

  it('feeds assessSpace, badging the stubs of inactive authors', () => {
    const entries = [held(A, 1, 1, true)];
    const s1 = integrity.assessSpace(entries);
    expect(s1).toMatchObject({ complete: false, stubsOnTop: [ref(A, 1, 1)], badgedStubs: [] });
    const s2 = integrity.assessSpace(entries, {}, (d) => d !== A);
    expect(s2).toMatchObject({ complete: true, stubsOnTop: [], badgedStubs: [ref(A, 1, 1)] });
  });
});

const rid = (n: number) => `01890a5d-ac96-774b-bcce-b302099a010${String(n)}`;

describe('floors and stubs on top', () => {
  const entries = [1, 2, 3].map((n) => held(A, n, 1, n === 2, rid(n)));

  it('completeFloors stops below an active author stub on top, known floor included', () => {
    expect(integrity.completeFloors(entries)).toEqual({ [A]: 1 });
    expect(integrity.completeFloors(entries, { [A]: 3 })).toEqual({ [A]: 1 });
    expect(integrity.completeFloors(entries, {}, () => false)).toEqual({ [A]: 3 });
    const first = [held(A, 1, 1, true, rid(1)), held(A, 2, 1, false, rid(2))];
    expect(integrity.completeFloors(first, { [B]: 4 })).toEqual({ [B]: 4 });
  });

  it('purgeFloors drops only the device entry that passes a stub on top', () => {
    const checkpoints = [{ authorDeviceId: B, floors: { [A]: 5, [B]: 4 } }];
    expect(integrity.purgeFloors(checkpoints, () => true, [ref(A, 5, 1)])).toEqual({ [B]: 4 });
    const kept = integrity.purgeFloors(checkpoints, () => true, [ref(A, 6, 1)]);
    expect(kept).toEqual(checkpoints[0]!.floors);
  });
});
