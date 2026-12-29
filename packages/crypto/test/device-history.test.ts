import { readFileSync } from 'node:fs';
import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { expect, it } from 'vitest';
import { lp, text } from '../src/encoding.js';
import * as C from '../src/index.js';

const path = new URL('./vectors-history.json', import.meta.url);
const v = JSON.parse(readFileSync(path, 'utf8')) as {
  valid: string;
  old: string;
  mismatch: string;
  higher: string;
  cases: [number, 'verified' | C.RecordErrorCode][];
};
const id = (n: number) => '01890a5d-ac96-774b-bcce-b302099a000' + String(n);
const user = { userId: 'u_abc', serverName: 'a.example' };
const deviceId = id(1),
  spaceId = id(2);
const secret = new Uint8Array(32).fill(1);
const author = { ...user, umkPub: ed25519.getPublicKey(secret), trust: 'pinned' as const };
const expected = { ...author, deviceId };
const dsk = new Uint8Array(32).fill(3);
const cert: C.DeviceCert = {
  ...user,
  deviceId,
  dskPub: p256.getPublicKey(dsk, false),
  securityLevel: 'software',
  createdAt: 1,
};
const rev = (devSeq: number): C.DeviceRevocation => ({
  ...user,
  deviceId,
  reason: 'retired',
  revokedAt: 2,
  cutoffs: [{ spaceId, devSeq }],
});
const proof = (n: number) => C.signDeviceHistory({ cert, revocation: rev(n) }, secret);
const store = new C.MemoryKeyStore();
store.sign = async (bytes) => p256.sign(bytes, dsk);
const keys = C.generateUserKeys();
const binding = { ...user, uekPub: keys.uek.publicKey };
const bindingSig = C.signObject(C.uekBindingCodec, binding, secret);
const counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
const g = await C.buildGenesis(
  { store, user, deviceId },
  { spaceId, counters, seen: {} },
  { ...author, ...binding, uekBindingSig: bindingSig },
);
const record = g.records.at(-1)!;
const ctx = { ...proof(3), author, keys: [g.ek, C.kPub(spaceId)], canWrite: () => true };

it('binds both unsigned encodings under one history label', () => {
  const input = lp(
    text('moneta:device-history:v2'),
    lp(C.deviceCertCodec.encode(cert), C.deviceRevocationCodec.encode(rev(3))),
  );
  expect(bytesToHex(ed25519.sign(input, secret))).toBe(v.valid);
  expect(bytesToHex(ctx.certSig)).toBe(v.valid);
  expect(C.verifyDeviceHistory(ctx, expected)).toBe(true);
  expect(C.verifyDeviceHistory({ ...ctx, certSig: hexToBytes(v.higher) }, expected)).toBe(false);
});

function rejected(row: C.RecordEnvelope, context: C.VerifyRecordContext, code: C.RecordErrorCode) {
  expect(() => C.verifyRecord(row, context)).toThrow(new C.RecordError(code));
  expect(() => C.verifyStub(C.stubOf(row), context)).toThrow(new C.RecordError(code));
}

it.each(v.cases)('checks sequence %i for records and stubs', async (devSeq, result) => {
  const inner = { payload: { n: 1 }, seen: {}, deleted: false, keyringHead: null };
  const row = await C.encryptRecord({ ...record, devSeq }, inner, g.ek, store);
  if (result === 'verified') {
    expect(C.verifyRecord(row, ctx)).toEqual({ status: 'verified', inner, keyIndex: 0 });
    expect(C.verifyStub(C.stubOf(row), ctx).devSeq).toBe(devSeq);
  } else rejected(row, ctx, result);
});

it('takes the lower limit, including zero for an absent space', () => {
  for (const [held, embedded] of [
    [2, 4],
    [4, 2],
    [3, 3],
  ] as const) {
    const revocation = rev(held);
    const signature = C.signObject(C.deviceRevocationCodec, revocation, secret);
    const { index } = C.buildRevocationIndex(user, [author.umkPub], [{ revocation, signature }]);
    const context = { ...ctx, ...proof(embedded), revocation: index };
    if (held === 3) expect(C.verifyRecord(record, context).status).toBe('verified');
    else rejected(record, context, 'revoked_device');
  }
  const absent = C.signDeviceHistory({ cert, revocation: { ...rev(3), cutoffs: [] } }, secret);
  rejected(record, { ...ctx, ...absent }, 'revoked_device');
});

it('rejects invalid Ed25519 points in the author key and history signature', () => {
  const invalid = new Uint8Array(32).fill(2);
  expect(() => ed25519.Point.fromBytes(invalid, true)).toThrow();
  rejected(record, { ...ctx, author: { ...author, umkPub: invalid } }, 'bad_device_cert');
  const certSig = ctx.certSig.slice();
  certSig.set(invalid);
  rejected(record, { ...ctx, certSig }, 'bad_device_cert');
});

it('rejects stripped, foreign, mismatched and old proofs', () => {
  const { historyRevocation, ...stripped } = ctx;
  rejected(record, stripped, 'bad_device_cert');
  rejected(record, { ...ctx, certSig: hexToBytes(v.old) }, 'bad_device_cert');
  rejected(
    record,
    {
      ...ctx,
      historyRevocation: { ...historyRevocation, deviceId: id(4) },
      certSig: hexToBytes(v.mismatch),
    },
    'bad_device_cert',
  );
  for (const change of [{ userId: 'u_bob' }, { serverName: 'b.example' }, { deviceId: id(4) }]) {
    expect(() =>
      C.signDeviceHistory({ cert, revocation: { ...rev(3), ...change } }, secret),
    ).toThrow(C.IdentityError);
    const foreign = C.signDeviceHistory(
      { cert: { ...cert, ...change }, revocation: { ...rev(3), ...change } },
      secret,
    );
    rejected(record, { ...ctx, ...foreign }, 'bad_device_cert');
  }
  expect(C.deviceHistoryCodec.valid({ cert, revocation: rev(-1) })).toBe(false);
  expect(C.deviceHistoryCodec.valid({ cert: { ...cert, createdAt: -1 }, revocation: rev(3) })).toBe(
    false,
  );
});

it('replays offline genesis only through the embedded limit', () => {
  const replay = (n: number) =>
    C.replayKeyring({
      spaceId,
      self: user,
      ownDevices: new Set([deviceId]),
      uekSecret: keys.uek.secretKey,
      knownKeys: new Map([[0, { ek: g.ek, hk: g.hk }]]),
      fullResync: false,
      isRevokedAbove: () => false,
      entries: g.records.map((record, i) => ({ record, seq: i + 1, ctx: { ...proof(n), author } })),
    });
  expect(replay(3).chain[0]?.record.recordId).toBe(record.recordId);
  expect(() => replay(2)).toThrow(new C.RecordError('revoked_device'));
});

it('requires an ordinary signature for activation, DPoP, ephemeral events and inbox', async () => {
  const ordinary = { cert, certSig: C.signObject(C.deviceCertCodec, cert, secret) };
  expect(C.verifyLiveDeviceCert(ordinary, expected)).toBe(true);
  expect(C.verifyLiveDeviceCert(ctx, expected)).toBe(false);
  expect(C.verifyLiveDeviceCert({ cert, certSig: ctx.certSig }, expected)).toBe(false);
  expect(C.verifyLiveDeviceCert({ ...ctx, ...ordinary }, expected)).toBe(false);
  await expect(
    C.sealInboxMessage(
      { type: 'verify', step: 'secret', transactionId: id(5), body: new Uint8Array(16) },
      ctx,
      cert,
      { ...author, binding, bindingSig },
      store,
    ),
  ).rejects.toMatchObject({ code: 'bad_device_cert' });
});

it('issues only bounded history and separate revocations across rotations', () => {
  const pin = { ...user, umkPub: keys.umk.publicKey };
  const other = { ...cert, deviceId: id(4) };
  const confirmed = [
    { cert, revocations: [rev(5), { ...rev(3), reason: 'compromised' as const }] },
    { cert: other, revocations: [{ ...rev(2), deviceId: other.deviceId }] },
  ];
  const active = { ...cert, deviceId: id(5) };
  const out = C.rotateCompromised(pin, keys, deviceId, [active], confirmed);
  expect(out.deviceCerts.map((s) => s.cert)).toEqual([active]);
  const next = { ...user, umkPub: out.keys.umk.publicKey };
  expect(out.deviceHistories.map((h) => h.historyRevocation)).toEqual([
    { ...rev(3), reason: 'compromised' },
    { ...rev(2), deviceId: other.deviceId },
  ]);
  for (const h of out.deviceHistories)
    expect(C.verifyDeviceHistory(h, { ...next, deviceId: h.cert.deviceId })).toBe(true);
  const { index, rejected } = C.buildRevocationIndex(user, [next.umkPub], out.revocations);
  expect(rejected).toEqual([]);
  expect(index.devices.get(deviceId)?.cutoffs.get(spaceId)).toBe(3);
  expect(index.devices.get(other.deviceId)?.cutoffs.get(spaceId)).toBe(2);
  const again = C.rotateCompromised(
    next,
    out.keys,
    deviceId,
    [],
    out.deviceHistories.map((h) => ({ cert: h.cert, revocations: [h.historyRevocation] })),
  );
  expect(
    C.verifyDeviceHistory(again.deviceHistories[0]!, {
      ...expected,
      umkPub: again.keys.umk.publicKey,
    }),
  ).toBe(true);
  expect(() => C.rotateCompromised(pin, keys, deviceId, [other], confirmed)).toThrow(
    new C.RevocationError('malformed'),
  );
  expect(() => C.rotateCompromised(pin, keys, deviceId, [], [{ cert, revocations: [] }])).toThrow(
    new C.RevocationError('malformed'),
  );
});

it('preserves normal record checks with a valid history proof', () => {
  rejected({ ...record, signature: new Uint8Array(64) }, ctx, 'bad_signature');
  rejected(record, { ...ctx, author: { ...author, trust: 'untrusted' } }, 'untrusted_author');
  expect(() => C.verifyRecord(record, { ...ctx, canWrite: () => false })).toThrow(
    new C.RecordError('no_write_rights'),
  );
  expect(() => C.verifyRecord(record, { ...ctx, keys: [] })).toThrow(
    new C.RecordError('bad_ciphertext'),
  );
  expect(C.deviceHistoryCodec.valid({ cert })).toBe(false);
});

it('never widens an absent space or accepts foreign rotation evidence', () => {
  const pin = { ...user, umkPub: keys.umk.publicKey };
  const rotate = (revocations: C.DeviceRevocation[]) =>
    C.rotateCompromised(pin, keys, deviceId, [], [{ cert, revocations }]);
  const absent = { ...rev(3), cutoffs: [] };
  for (const limits of [
    [rev(3), absent],
    [absent, rev(3)],
  ]) {
    const out = rotate(limits);
    rejected(
      record,
      { ...ctx, ...out.deviceHistories[0]!, author: { ...author, umkPub: out.keys.umk.publicKey } },
      'revoked_device',
    );
  }
  expect(() => rotate([rev(3), { ...rev(3), userId: 'u_bob' }])).toThrow(
    new C.RevocationError('malformed'),
  );
});
