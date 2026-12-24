import * as crypto from '@moneta/crypto';
import { RECORD_KINDS, toBase64url, type RecordPayload } from '@moneta/schema';
import { expect, expectTypeOf, it, vi } from 'vitest';
import type { AuthenticatedEntry, AuthorContext } from '../src/local/authorship.js';
import { readPayload } from '../src/sync/payload.js';

const user = { userId: 'u_abc', serverName: 'example.com' };
const spaceId = '01890a5d-ac96-774b-bcce-b302099a0001';
const recordId = '01890a5d-ac96-774b-bcce-b302099a0002';
const deviceId = recordId;
const { umk } = crypto.generateUserKeys();
const next = crypto.generateUserKeys();
const store = new crypto.MemoryKeyStore();
const dskPub = crypto.publicKeyFromJwk(await store.generateSigningKey());
const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
const ctx: AuthorContext = {
  cert,
  certSig: crypto.signObject(crypto.deviceCertCodec, cert, umk.secretKey),
  author: { ...user, umkPub: umk.publicKey, trust: 'pinned' },
  revocation: crypto.buildRevocationIndex(user, [umk.publicKey], []).index,
};
const keys = { ek: crypto.generateSpaceKey(), hk: crypto.generateSpaceKey() };
const trials = { ...keys, k_pub: crypto.kPub(spaceId) };
const position = { epoch: 1, devSeq: 2, prevHash: new Uint8Array(32) };
const header = { spaceId, recordId, authorDeviceId: deviceId, ...position };
const member = { ...user, role: 'admin' as const };
const encoded = (length: number) => toBase64url(new Uint8Array(length));
const cross = { ...user, userId: 'u_contact', umkPub: next.umk.publicKey };
const revocation = { ...user, deviceId, reason: 'retired' as const, revokedAt: 1, cutoffs: [] };
const rotation = {
  ...user,
  oldUmkPub: umk.publicKey,
  newUmkPub: next.umk.publicKey,
  newUekPub: next.uek.publicKey,
};
const sign = <T>(
  codec: Parameters<typeof crypto.signObject<T>>[0],
  object: T,
  key = umk.secretKey,
) => toBase64url(crypto.signObject(codec, object, key));
const signatures = {
  old: sign(crypto.umkRotationCodec, rotation),
  new: sign(crypto.umkRotationCodec, rotation, next.umk.secretKey),
};
const rotated = {
  ...user,
  oldUmkPub: toBase64url(umk.publicKey),
  newUmkPub: toBase64url(next.umk.publicKey),
  newUekPub: toBase64url(next.uek.publicKey),
};
const crossPayload = {
  object: { ...cross, umkPub: toBase64url(cross.umkPub) },
  signature: sign(crypto.crossSignCodec, cross),
};
const revokeSig = sign(crypto.deviceRevocationCodec, revocation);
const revokePayload = { object: revocation, signature: revokeSig };

// For each kind, columns are EK, HK and K_pub. Each column lists ledger, chat, personal.
// prettier-ignore
const matrix = {
  transaction: [{ amount: 15, currency: 'USD', occurredAt: 1 }, 'V--', 'V--', '---'],
  category: [{ name: 'Groceries' }, 'V--', 'V--', '---'],
  wallet_meta: [{ name: 'Wallet', baseCurrency: 'USD' }, 'V--', 'V--', '---'],
  budget: [{ amount: 10, currency: 'USD', period: 'weekly' }, 'V--', 'V--', '---'],
  opening_snapshot: [{ ...user, historyFrom: 1, admissionHash: encoded(32), balanceSealVersion: 2, sealedBalances: [{ ...user, enc: encoded(32), ct: encoded(272) }], config: { categories: [], budgets: [] }, configStale: false, cut: {}, coveredIds: [], coveredIdsComplete: true }, 'V--', '---', '---'],
  linked_chat: [{ chatSpaceId: recordId }, 'V--', '---', '---'],
  message: [{ body: 'Hi', sentAt: 1 }, '-V-', '-V-', '---'],
  contact: [{ ...user, umkPub: encoded(32), verified: false, pinnedAt: 1 }, '--V', '---', '---'],
  cross_sign: [crossPayload, '--V', '---', '---'],
  device_revocation: [revokePayload, '--V', '---', '---'],
  umk_rotation: [{ object: rotated, signatures }, '--V', '---', '---'],
  checkpoint: [{ floors: {} }, 'VVV', '---', '---'],
  membership: [{ ...member, action: 'role' }, 'VVV', '---', '---'],
  key_share: [{ ...user, enc: encoded(32), ct: encoded(105) }, 'VVV', '---', '---'],
  member_list: [{ members: [member] }, 'VVV', '---', '---'],
  epoch: [{ epoch: 1, sealed: [{ ...member, enc: encoded(32), ct: encoded(81) }] }, '---', '---', 'VVV'],
} satisfies Record<RecordPayload['kind'], [object, string, string, string]>;

const trustedUmks = [umk.publicKey];
const canWrite = () => true;
const access = { spaceKind: 'ledger', canWrite, verdict: undefined, trustedUmks } as const;
const invalid = (reason: string) => ({ status: 'invalid', reason });
const rejected = invalid('bad_payload');
const candidate = (entry: crypto.RecordEnvelope): AuthenticatedEntry => {
  const link = crypto.chainLinkOf(entry);
  return { status: 'authenticated', entry, ctx, link };
};
const signed = (payload: unknown, key = keys.ek, deleted = false, schemaVersion = 1) => {
  const inner = { payload, deleted, seen: {}, keyringHead: null };
  const version = deleted || key === keys.hk ? 2 : 1;
  return crypto.encryptRecord({ ...header, schemaVersion, version }, inner, key, store);
};
const read = (row: AuthenticatedEntry, patch?: Partial<Parameters<typeof readPayload>[1]>) =>
  readPayload(row, { ...access, keys, ...patch });

it('enforces every kind × key class × space combination', async () => {
  expect(Object.keys(matrix).sort()).toEqual([...RECORD_KINDS].sort());
  const spaces = ['ledger', 'chat', 'personal'] as const;
  for (const [kind, [fields, ...columns]] of Object.entries(matrix))
    for (const [i, keyClass] of (['ek', 'hk', 'k_pub'] as const).entries())
      for (const [j, spaceKind] of spaces.entries()) {
        const row = candidate(await signed({ kind, ...fields }, trials[keyClass]));
        const verified = { status: 'verified', keyClass, inner: { payload: { kind } } };
        expect(read(row, { spaceKind }), [kind, keyClass, spaceKind].join('/')).toMatchObject(
          columns[i]?.[j] === 'V' ? verified : rejected,
        );
      }
});

it('checks rights and signatures before future format', async () => {
  const row = await signed({ kind: 'category', ...matrix.category[0] });
  const format = 2;
  const input = crypto.recordSigningInput(format, crypto.recordAad(row), row.nonce, row.ciphertext);
  const future = candidate({ ...row, format, signature: await store.sign(input) });
  const canWrite = vi.fn(() => false);
  expect(read(future, { canWrite })).toEqual(invalid('no_write_rights'));
  expect(canWrite).toHaveBeenCalledWith(user, header.epoch);
  expect(read(future)).toEqual({ status: 'newer_format', format });
  expect(read(candidate({ ...row, format }))).toEqual(invalid('bad_signature'));
  expect(read({ ...future, entry: crypto.stubOf(row) })).toEqual(invalid('malformed'));
  expectTypeOf<Parameters<typeof readPayload>[0]['ctx']>().toEqualTypeOf<AuthorContext>();
});

it('distinguishes hidden, missing keys, corrupt and replay-excluded rows', async () => {
  const wrongKey = crypto.generateSpaceKey();
  const row = candidate(await signed({ kind: 'category', ...matrix.category[0] }, wrongKey));
  const partial = { ek: keys.ek };
  expect(read(row, { keys: partial }).status).toBe('hidden');
  expect(readPayload(row, access).status).toBe('pending_key');
  expect(read(row)).toEqual(invalid('bad_ciphertext'));
  expect(read(row, { keys: partial, verdict: { state: 'superseded' } }).status).toBe('superseded');
  const role = candidate(await signed({ kind: 'membership', ...matrix.membership[0] }));
  expect(read(role, { verdict: { state: 'skipped' } }).status).toBe('skipped');
  expect(read(role, { verdict: { state: 'pending' } }).status).toBe('pending_key');
  const pending = { state: 'pending', reason: 'awaiting_transition' } as const;
  expect(read(role, { verdict: pending }).status).toBe('verified');
});

it('checks kindless and known-target deletions', async () => {
  const row = candidate(await signed(null, keys.hk, true));
  expect(read(row)).toMatchObject({ status: 'verified', inner: { payload: null, deleted: true } });
  expect(read(row, { spaceKind: 'personal' })).toEqual(rejected);
  expect(read(row, { targetKind: 'linked_chat' })).toEqual(rejected);
  expect(read(candidate(await signed(null, trials.k_pub, true)))).toEqual(rejected);
});

const category = { kind: 'category', ...matrix.category[0] };
it.each([
  [{ ...category, typo: true }, false, 1],
  [category, false, 2],
])('rejects invalid inner payload (%j, %s, %d)', async (payload, deleted, version) => {
  expect(read(candidate(await signed(payload, keys.ek, deleted, version)))).toEqual(rejected);
});

// verifyRecord shares this validator, so neither form reaches readPayload.
it.each([
  [category, true],
  [null, false],
])('cannot sign a malformed deletion (%j, %s)', async (payload, deleted) => {
  await expect(signed(payload, keys.ek, deleted)).rejects.toThrow('bad_payload');
});

it.each([
  { kind: 'cross_sign', ...crossPayload, signature: encoded(64) },
  { kind: 'device_revocation', ...revokePayload, signature: encoded(64) },
  { kind: 'umk_rotation', object: rotated, signatures: { ...signatures, old: encoded(64) } },
  { kind: 'umk_rotation', object: rotated, signatures: { ...signatures, new: encoded(64) } },
])('rejects an invalid nested $kind signature', async (payload) => {
  expect(read(candidate(await signed(payload)), { spaceKind: 'personal' })).toEqual(rejected);
});

const later = crypto.generateUserKeys();
const last = crypto.generateUserKeys();
const personal = { spaceKind: 'personal' } as const;
const rotationPayload = (from: typeof later, to: typeof later, owner = user) => {
  const object = {
    ...owner,
    oldUmkPub: from.umk.publicKey,
    newUmkPub: to.umk.publicKey,
    newUekPub: to.uek.publicKey,
  };
  return {
    kind: 'umk_rotation',
    object: {
      ...owner,
      oldUmkPub: toBase64url(object.oldUmkPub),
      newUmkPub: toBase64url(object.newUmkPub),
      newUekPub: toBase64url(object.newUekPub),
    },
    signatures: {
      old: sign(crypto.umkRotationCodec, object, from.umk.secretKey),
      new: sign(crypto.umkRotationCodec, object, to.umk.secretKey),
    },
  };
};

it.each([
  { kind: 'cross_sign', ...crossPayload },
  { kind: 'device_revocation', ...revokePayload },
])('accepts a $kind signed by an earlier trusted UMK only', async (payload) => {
  const row = candidate(await signed(payload));
  const history = [umk.publicKey, later.umk.publicKey];
  expect(read(row, { ...personal, trustedUmks: history }).status).toBe('verified');
  expect(read(row, { ...personal, trustedUmks: [later.umk.publicKey] })).toEqual(rejected);
});

it('binds a UMK rotation to the trusted history', async () => {
  const trustedUmks = [umk.publicKey, next.umk.publicKey, last.umk.publicKey];
  const first = candidate(await signed({ kind: 'umk_rotation', object: rotated, signatures }));
  expect(read(first, { ...personal, trustedUmks }).status).toBe('verified');
  for (const known of [umk, next.umk])
    expect(read(first, { ...personal, trustedUmks: [known.publicKey] }).status).toBe('verified');
  const unrelated = candidate(await signed(rotationPayload(later, last)));
  expect(read(unrelated, personal)).toEqual(rejected);
});

it.each([{ userId: 'u_other' }, { serverName: 'other.example' }])(
  'rejects a validly signed revocation or rotation for %j',
  async (patch) => {
    const object = { ...revocation, ...patch };
    const signature = sign(crypto.deviceRevocationCodec, object);
    for (const payload of [
      { kind: 'device_revocation', object, signature },
      rotationPayload({ ...later, umk }, next, { ...user, ...patch }),
    ])
      expect(read(candidate(await signed(payload)), personal)).toEqual(rejected);
  },
);

it('keeps authorship errors and invalid verdicts whatever keys are held', async () => {
  const envelope = await signed(category);
  const forged = candidate({ ...envelope, signature: new Uint8Array(64) });
  const corrupt = candidate(await signed(category, crypto.generateSpaceKey()));
  const state = { verdict: { state: 'invalid' } } as const;
  for (const held of [{}, { keys: { ek: keys.ek } }]) {
    const options = { ...access, ...held };
    expect(readPayload(forged, options)).toEqual(invalid('bad_signature'));
    expect(readPayload(corrupt, { ...options, ...state })).toEqual(invalid('bad_ciphertext'));
  }
  expect(read(candidate(envelope), state)).toEqual(rejected);
});

it('hides rows from before the from-join admission', async () => {
  const row = candidate(await signed(category));
  const unkeyed = (firstReadableEpoch: number) =>
    readPayload(row, { ...access, firstReadableEpoch }).status;
  expect(unkeyed(header.epoch + 1)).toBe('hidden');
  expect(unkeyed(header.epoch)).toBe('pending_key');
});

it('limits the pending exception to role changes', async () => {
  const verdict = { state: 'pending', reason: 'awaiting_transition' } as const;
  for (const payload of [category, { kind: 'membership', ...member, action: 'add' }])
    expect(read(candidate(await signed(payload)), { verdict }).status).toBe('pending_key');
});

it('rejects HK at version 1, a foreign epoch and schema version 0', async () => {
  const inner = { payload: category, deleted: false, seen: {}, keyringHead: null };
  const first = { ...header, schemaVersion: 1, version: 1 };
  const hk = await crypto.encryptRecord(first, inner, keys.hk, store);
  expect(read(candidate(hk))).toEqual(rejected);
  const epoch = { kind: 'epoch', ...matrix.epoch[0], epoch: header.epoch + 1 };
  expect(read(candidate(await signed(epoch, trials.k_pub)))).toEqual(rejected);
  expect(read(candidate(await signed(null, keys.ek, true, 0)))).toEqual(rejected);
});

it('follows the target kind and replay verdict of a deletion', async () => {
  const ek = candidate(await signed(null, keys.ek, true));
  const hk = candidate(await signed(null, keys.hk, true));
  const targetKind = 'membership';
  const w22 = { state: 'skipped', reason: 'W22' } as const;
  const withdrawal = { state: 'applied', reason: 'withdrawal' } as const;
  expect(read(ek, { targetKind: 'category' }).status).toBe('verified');
  expect(read(ek, { targetKind })).toEqual(rejected);
  expect(read(ek, { targetKind, verdict: { state: 'applied' } })).toEqual(rejected);
  expect(read(ek, { targetKind, verdict: { state: 'skipped' } })).toEqual(rejected);
  expect(read(ek, { targetKind, verdict: w22 }).status).toBe('skipped');
  expect(read(hk, { targetKind, verdict: w22 })).toEqual(rejected);
  expect(read(ek, { targetKind, verdict: withdrawal }).status).toBe('verified');
  expect(read(ek, { targetKind: 'epoch', verdict: withdrawal }).status).toBe('verified');
  expect(read(hk, { targetKind, verdict: withdrawal })).toEqual(rejected);
});
