import { describe, expect, it } from 'vitest';
import { randomBytes } from '@noble/hashes/utils.js';
import { open, seal } from '../../src/v2/aead.js';
import { publicKeyFromJwk, type DeviceKeyStore } from '../../src/v2/device-keystore.js';
import { pad, text, unpad } from '../../src/v2/encoding.js';
import {
  deviceCertCodec,
  generateUserKeys,
  signObject,
  type DeviceCert,
} from '../../src/v2/identity.js';
import {
  checkRollback,
  encryptRecord,
  MAX_VERSION,
  recordAad,
  RecordError,
  recordSigningInput,
  verifyRecord,
  type RecordEnvelope,
  type RecordHeader,
  type RecordInner,
  type VerifyRecordContext,
} from '../../src/v2/records.js';
import { MemoryKeyStore } from '../../src/v2/testing/memory-keystore.js';

const user = { userId: 'u_abc234', serverName: 'example.com' };
const umk = generateUserKeys().umk;
const store = new MemoryKeyStore();
const cert: DeviceCert = {
  ...user,
  deviceId: '01890a5d-ac96-774b-bcce-b302099a8057',
  dskPub: publicKeyFromJwk(await store.generateSigningKey()),
  securityLevel: 'software',
  createdAt: 1_765_800_000_000,
};
const certSig = signObject(deviceCertCodec, cert, umk.secretKey);
const ek = randomBytes(32);

const header: RecordHeader = {
  spaceId: '01890a5d-ac96-774b-bcce-b302099a0001',
  recordId: '01890a5d-ac96-774b-bcce-b302099a0002',
  epoch: 3,
  schemaVersion: 1,
  authorDeviceId: cert.deviceId,
  version: 1,
  devSeq: 7,
  prevHash: new Uint8Array(32).fill(7),
};
const HASH = 'A'.repeat(42) + 'E';
const inner: RecordInner = {
  payload: { kind: 'tx', amount: 125_000, note: 'phở' },
  deleted: false,
  seen: { [cert.deviceId]: 6 },
  keyringHead: { recordId: '01890a5d-ac96-774b-bcce-b302099a0003', version: 2, hash: HASH },
};
const head = inner.keyringHead!;

const ctx = (over: Partial<VerifyRecordContext> = {}): VerifyRecordContext => ({
  cert,
  certSig,
  author: { ...user, umkPub: umk.publicKey, trust: 'pinned' },
  canWrite: () => true,
  keys: [ek],
  ...over,
});

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof RecordError) return e.code;
    throw e;
  }
  return 'ok';
};

const record = await encryptRecord(header, inner, ek, store);

describe('recordAad', () => {
  it('binds every header field', () => {
    const base = recordAad(header);
    const changes: Partial<RecordHeader>[] = [
      { spaceId: '01890a5d-ac96-774b-bcce-b302099a0009' },
      { recordId: '01890a5d-ac96-774b-bcce-b302099a0009' },
      { epoch: 4 },
      { schemaVersion: 2 },
      { authorDeviceId: '01890a5d-ac96-774b-bcce-b302099a0009' },
      { version: 2 },
      { devSeq: 8 },
      { prevHash: new Uint8Array(32).fill(8) },
    ];
    for (const change of changes) expect(recordAad({ ...header, ...change })).not.toEqual(base);
  });

  it('rejects malformed headers', () => {
    const bad: Partial<RecordHeader>[] = [
      { spaceId: 'not-a-uuid' },
      { recordId: '01890A5D-AC96-774B-BCCE-B302099A0002' },
      { epoch: -1 },
      { epoch: 1.5 },
      { schemaVersion: 40_000 },
      { version: 0 },
      { version: MAX_VERSION + 1 },
      { devSeq: 0 },
      { prevHash: new Uint8Array(31) },
      { devSeq: 1, prevHash: new Uint8Array(32).fill(1) },
    ];
    for (const change of bad)
      expect(code(() => recordAad({ ...header, ...change }))).toBe('malformed');
  });
});

describe('encryptRecord', () => {
  it('pads to 256, encrypts under the AAD and signs with the device key', () => {
    expect((record.ciphertext.length - 16) % 256).toBe(0);
    const plain = open(ek, record.nonce, record.ciphertext, recordAad(header));
    expect(JSON.parse(new TextDecoder().decode(unpad(plain)))).toEqual(inner);
    expect(record.format).toBe(1);
    expect(
      recordSigningInput(record.format, recordAad(header), record.nonce, record.ciphertext),
    ).toHaveLength(4 + 16 + 4 + 8 + 4 + recordAad(header).length + 4 + 24 + 4 + 32);
  });

  it('uses a fresh nonce every time', async () => {
    const again = await encryptRecord(header, inner, ek, store);
    expect(again.nonce).not.toEqual(record.nonce);
  });

  it('rejects an invalid inner', async () => {
    const bad: unknown[] = [
      { ...inner, payload: undefined },
      { ...inner, payload: { n: 2 ** 53 } },
      { ...inner, payload: { n: Number.NaN } },
      { ...inner, payload: new Date() },
      { ...inner, deleted: 'no' },
      { ...inner, seen: { 'not-a-uuid': 1 } },
      { ...inner, seen: { [cert.deviceId]: 0 } },
      { ...inner, keyringHead: { ...head, version: 0 } },
      { ...inner, keyringHead: { ...head, extra: 1 } },
      { ...inner, keyringHead: { recordId: head.recordId, version: 2 } },
      { ...inner, keyringHead: { ...head, hash: `${head.hash}=` } },
      { ...inner, keyringHead: { ...head, hash: 'A'.repeat(42) } },
      { ...inner, keyringHead: { ...head, hash: 'A'.repeat(44) } },
      { ...inner, keyringHead: { ...head, hash: 'A'.repeat(42) + 'F' } },
    ];
    for (const value of bad)
      await expect(encryptRecord(header, value as RecordInner, ek, store)).rejects.toMatchObject({
        code: 'bad_payload',
      });
  });

  it('accepts a null keyringHead and drops unknown inner keys', async () => {
    const extra = { ...inner, keyringHead: null, leak: 'x' } as RecordInner;
    const out = verifyRecord(await encryptRecord(header, extra, ek, store), ctx());
    expect(out).toMatchObject({ inner: { ...inner, keyringHead: null } });
  });

  it('rejects a malformed header and a store returning a bad signature', async () => {
    await expect(encryptRecord({ ...header, version: 0 }, inner, ek, store)).rejects.toMatchObject({
      code: 'malformed',
    });
    class DerStore extends MemoryKeyStore {
      override async sign(): Promise<Uint8Array> {
        return new Uint8Array(70);
      }
    }
    const derStore: DeviceKeyStore = new DerStore();
    await expect(encryptRecord(header, inner, ek, derStore)).rejects.toMatchObject({
      code: 'bad_signature',
    });
  });
});

describe('verifyRecord', () => {
  it('returns the inner and which key opened it', () => {
    expect(verifyRecord(record, ctx({ keys: [randomBytes(32), ek] }))).toEqual({
      status: 'verified',
      inner,
      keyIndex: 1,
    });
  });

  it('fails each step of the chain with its own error', async () => {
    const other = generateUserKeys().umk;
    const otherStore = new MemoryKeyStore();
    await otherStore.generateSigningKey();
    const forged = await encryptRecord(header, inner, ek, otherStore);
    const cases: [RecordEnvelope, VerifyRecordContext, string][] = [
      [{ ...record, nonce: new Uint8Array(12) }, ctx(), 'malformed'],
      [{ ...record, epoch: -1 }, ctx(), 'malformed'],
      [forged, ctx(), 'bad_signature'],
      [
        record,
        ctx({ certSig: signObject(deviceCertCodec, cert, other.secretKey) }),
        'bad_device_cert',
      ],
      [
        record,
        ctx({ author: { ...user, userId: 'u_zzz', umkPub: umk.publicKey, trust: 'pinned' } }),
        'bad_device_cert',
      ],
      [{ ...record, authorDeviceId: header.recordId }, ctx(), 'bad_signature'],
      [
        record,
        ctx({ author: { ...user, umkPub: umk.publicKey, trust: 'untrusted' } }),
        'untrusted_author',
      ],
      [record, ctx({ canWrite: (_u, epoch) => epoch !== 3 }), 'no_write_rights'],
      [record, ctx({ keys: [randomBytes(32)] }), 'bad_ciphertext'],
      [record, ctx({ keys: [] }), 'bad_ciphertext'],
    ];
    for (const [rec, c, expected] of cases) expect(code(() => verifyRecord(rec, c))).toBe(expected);
  });

  it('rejects a cert for another device even when the signature is valid', () => {
    const otherCert = { ...cert, deviceId: '01890a5d-ac96-774b-bcce-b302099a0009' };
    const sig = signObject(deviceCertCodec, otherCert, umk.secretKey);
    expect(code(() => verifyRecord(record, ctx({ cert: otherCert, certSig: sig })))).toBe(
      'bad_device_cert',
    );
  });

  it('rejects a signed record whose plaintext is not a valid inner', async () => {
    const aad = recordAad(header);
    for (const plain of [text('{}'), pad(text('not json')), pad(text('{"payload":1}'))]) {
      const { nonce, ciphertext } = seal(ek, plain, aad);
      const signature = await store.sign(recordSigningInput(1, aad, nonce, ciphertext));
      const garbage = { ...header, format: 1, nonce, ciphertext, signature };
      expect(code(() => verifyRecord(garbage, ctx()))).toBe('bad_payload');
    }
  });

  it('accepts a verified author', () => {
    const author = { ...user, umkPub: umk.publicKey, trust: 'verified' as const };
    expect(code(() => verifyRecord(record, ctx({ author })))).toBe('ok');
  });
});

describe('checkRollback', () => {
  const guard = (held: number | undefined, incoming: number) =>
    code(() => {
      checkRollback(held, incoming);
    });

  it('rejects a version lower than the held one', () => {
    expect(guard(3, 2)).toBe('rollback');
    expect(guard(3, 3)).toBe('ok');
    expect(guard(3, 4)).toBe('ok');
    expect(guard(undefined, 1)).toBe('ok');
    expect(guard(undefined, 0)).toBe('malformed');
    expect(guard(1, MAX_VERSION + 1)).toBe('malformed');
  });
});
