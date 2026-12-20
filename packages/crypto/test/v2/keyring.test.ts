import { describe, expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { base64url } from '../../src/v2/dpop.js';
import { text } from '../../src/v2/encoding.js';
import { HpkeError } from '../../src/v2/hpke.js';
import { generateUserKeys, signObject, uekBindingCodec } from '../../src/v2/identity.js';
import type { UserKeys, UserRef } from '../../src/v2/identity.js';
import { hkdf } from '../../src/v2/kdf.js';
import {
  decodeBundle,
  emptyKeyringState,
  encodeBundle,
  kPub,
  KeyringError,
  memberKey,
  openBundle,
  parseKeyringPayload,
  sealBundle,
  stateAtNext,
  validateGenesis,
  validateTransition,
} from '../../src/v2/keyring.js';
import type * as K from '../../src/v2/keyring.js';
import { GENESIS_PREV_HASH, keyringHeadOf, RecordError } from '../../src/v2/records.js';
import type { ChainLink, RecordHeader, UmkTrust } from '../../src/v2/records.js';

type Change = K.CoveredRecord<K.MembershipPayload>;

const SPACE = '01890a5d-ac96-774b-bcce-b302099a0001';
const DEV_A = '01890a5d-ac96-774b-bcce-b302099a00d1';
const DEV_B = '01890a5d-ac96-774b-bcce-b302099a00d2';
const u = (name: string): UserRef => ({ userId: `u_${name}`, serverName: 'a.example' });
type Four = [UserRef, UserRef, UserRef, UserRef];
const [alice, bob, carol, dave] = ['alice', 'bob', 'carol', 'dave'].map(u) as Four;
const withRole = (role: K.Role) => (r: UserRef, historyFrom?: number) =>
  (historyFrom === undefined ? { ...r, role } : { ...r, role, historyFrom }) as K.Member;
const admin = withRole('admin');
const member = withRole('member');
const state = (epoch: number, ...ms: K.Member[]): K.KeyringState => ({
  epoch,
  members: new Map(ms.map((m) => [memberKey(m), m])),
});
const sorted = (s: K.KeyringState) =>
  [...s.members.values()].sort((a, b) => (a.userId < b.userId ? -1 : 1));

const ENC = base64url(new Uint8Array(32));
const CT = base64url(new Uint8Array(81));
const NONE: K.Covered = { roleChanges: [], keyShares: [] };
const roles = (...roleChanges: Change[]): K.Covered => ({ roleChanges, keyShares: [] });
type Action = K.MembershipPayload['action'];
const op = (action: Action, m: K.Member) => ({ kind: 'membership' as const, action, ...m });
const change = (author: UserRef, authorDeviceId: string, devSeq: number, m: K.Member): Change => ({
  author,
  authorDeviceId,
  devSeq,
  payload: op('role', m),
});

const header = (epoch: number, devSeq: number, deviceId = DEV_A): RecordHeader => ({
  spaceId: SPACE,
  recordId: `01890a5d-ac96-774b-bcce-b3020999${String(devSeq).padStart(4, '0')}`,
  epoch,
  schemaVersion: 1,
  authorDeviceId: deviceId,
  version: 1,
  devSeq,
  prevHash: devSeq === 1 ? GENESIS_PREV_HASH : new Uint8Array(32).fill(devSeq),
});
const parentOf = (epoch: number): ChainLink => ({
  ...header(epoch, 1, DEV_B),
  format: 1,
  nonce: randomBytes(24),
  ciphertextHash: sha256(randomBytes(40)),
});

// A transition its builder believes valid: member_list and sealed follow stateAtNext.
function build(s: K.KeyringState, changes: K.MembershipPayload[], by = alice, covered = NONE) {
  const e1 = s.epoch + 1;
  const ek = randomBytes(32);
  const parent = parentOf(s.epoch);
  const next = sorted(stateAtNext(s, changes, covered).state);
  const rec = <P>(payload: P, i: number) => ({ header: header(e1, i + 1), payload, key: ek });
  const records: K.Transition['records'] = changes.map(rec);
  if (changes.some((c) => c.action === 'add'))
    records.push(rec({ kind: 'member_list', members: next } as const, records.length));
  const sealed = next.map(({ historyFrom: _h, ...m }) => ({ ...m, enc: ENC, ct: CT }));
  const epochRecord: K.EpochRecord = {
    header: header(e1, records.length + 1),
    payload: { kind: 'epoch', epoch: e1, sealed },
    key: kPub(SPACE),
    keyringHead: s.epoch < 0 ? null : keyringHeadOf(parent),
  };
  const t: K.Transition = { author: by, ek, records, covered, epochRecord };
  return { parent, t };
}

type Flip = (t: K.Transition) => unknown;
const r0 = (t: K.Transition) => t.records[0] as K.OpenedKeyringRecord<K.MembershipPayload>;
const h0 = (t: K.Transition) => r0(t).header;
const ep = (t: K.Transition) => t.epochRecord;
const sealedOf = (t: K.Transition) => t.epochRecord.payload.sealed;
const otherHead: Flip = (t) => (ep(t).keyringHead = keyringHeadOf(parentOf(4)));
function toEpoch(n: number): Flip {
  return (t) => (ep(t).header.epoch = ep(t).payload.epoch = n);
}

const verdictOf = (v: K.TransitionVerdict) => (v.valid ? 'valid' : v.reason);
const reason = (s: K.KeyringState, parent: ChainLink, t: K.Transition) =>
  verdictOf(validateTransition(s, parent, t));

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof RecordError || error instanceof KeyringError) return error.code;
    if (error instanceof HpkeError) return 'hpke';
    throw error;
  }
  return 'none';
};

function recipient({ uek, umk }: UserKeys, who: UserRef, trust: UmkTrust): K.BundleRecipient {
  const uekPub = uek.publicKey;
  const uekBindingSig = signObject(uekBindingCodec, { ...who, uekPub }, umk.secretKey);
  return { ...who, uekPub, uekBindingSig, umkPub: umk.publicKey, trust };
}

describe('parseKeyringPayload', () => {
  const share = (items: number) => base64url(new Uint8Array(20 + 85 * items));
  const valid: [K.KeyClass, Record<string, unknown>][] = [
    ['ek', { kind: 'membership', ...alice, action: 'add', role: 'member', historyFrom: 3 }],
    ['hk', { kind: 'membership', ...alice, action: 'remove', role: 'admin' }],
    ['k_pub', { kind: 'epoch', epoch: 2, sealed: [{ ...alice, role: 'admin', enc: ENC, ct: CT }] }],
    ['ek', { kind: 'key_share', ...bob, enc: ENC, ct: share(1) }],
    ['ek', { kind: 'key_share', ...bob, enc: ENC, ct: share(2) }],
    ['ek', { kind: 'member_list', members: [admin(alice), member(bob, 4)] }],
  ];

  it.each(valid)('round-trips a %s payload', (keyClass, payload) => {
    const parsed = parseKeyringPayload(JSON.parse(JSON.stringify(payload)), keyClass);
    expect(parsed).toEqual(payload);
  });

  const entry = { ...alice, role: 'admin', enc: ENC, ct: CT };
  const epochWith = (e: object) => ({ kind: 'epoch', epoch: 1, sealed: [{ ...entry, ...e }] });
  const listOf = (...members: object[]) => ({ kind: 'member_list', members });
  const shareOf = (ct: string) => ({ kind: 'key_share', ...bob, enc: ENC, ct });
  const bytes = (n: number) => base64url(new Uint8Array(n));
  const bad: [string, K.KeyClass, unknown][] = [
    ['extra key', 'ek', { ...listOf(), extra: 1 }],
    ['missing key', 'ek', { kind: 'membership', ...alice, action: 'add' }],
    ['unknown kind', 'ek', { kind: 'invite', ...alice }],
    ['not an object', 'ek', [1]],
    ['role owner', 'ek', { kind: 'membership', ...alice, action: 'add', role: 'owner' }],
    ['unknown action', 'ek', { kind: 'membership', ...alice, action: 'ban', role: 'admin' }],
    ['31-byte enc', 'k_pub', epochWith({ enc: bytes(31) })],
    ['80-byte sealed ct', 'k_pub', epochWith({ ct: bytes(80) })],
    ['padded base64url', 'k_pub', epochWith({ ct: `${CT}=` })],
    ['non-canonical base64url', 'k_pub', epochWith({ enc: `${ENC.slice(0, -1)}B` })],
    ['negative epoch', 'k_pub', { ...epochWith({}), epoch: -1 }],
    ['fractional historyFrom', 'ek', listOf({ ...admin(alice), historyFrom: 1.5 })],
    ['uppercase server_name', 'ek', listOf({ ...admin(alice), serverName: 'A.example' })],
    ['bad user_id', 'ek', listOf({ ...admin(alice), userId: 'alice' })],
    ['duplicate member', 'ek', listOf(admin(alice), member(alice))],
    ['duplicate sealed', 'k_pub', { kind: 'epoch', epoch: 1, sealed: [entry, entry] }],
    ['sealed not a list', 'k_pub', { kind: 'epoch', epoch: 1, sealed: {} }],
    ['104-byte key_share ct', 'ek', shareOf(bytes(104))],
    ['20-byte key_share ct', 'ek', shareOf(bytes(20))],
    ['membership under K_pub', 'k_pub', valid[0]?.[1]],
    ['epoch under EK', 'ek', valid[2]?.[1]],
    ['epoch under HK', 'hk', valid[2]?.[1]],
  ];

  it.each(bad)('rejects %s as bad_payload', (_name, keyClass, value) => {
    expect(code(() => parseKeyringPayload(value, keyClass))).toBe('bad_payload');
  });
});

describe('kPub', () => {
  it('is HKDF(space_id, keyring-public label), one per space', () => {
    expect(kPub(SPACE)).toEqual(hkdf(text(SPACE), 'moneta:keyring-public:v2'));
    expect(kPub(SPACE)).not.toEqual(kPub(DEV_A));
  });

  it('rejects a non-canonical space_id', () => {
    expect(code(() => kPub(SPACE.toUpperCase()))).toBe('malformed');
  });
});

describe('encodeBundle / decodeBundle', () => {
  const ek = randomBytes(32);
  const hk = randomBytes(32);

  it('round-trips with and without HK in 65 bytes', () => {
    for (const b of [{ ek, hk }, { ek }] as K.Bundle[]) {
      const encoded = encodeBundle(b);
      expect([encoded.length, encoded[0]]).toEqual([65, b.hk ? 1 : 0]);
      expect(decodeBundle(encoded)).toEqual(b);
    }
  });

  it('rejects flag 0x02, 64 bytes and flag 0 with a non-zero HK byte', () => {
    const flagged = encodeBundle({ ek, hk });
    flagged[0] = 0x02;
    const stray = encodeBundle({ ek });
    stray[64] = 1;
    for (const b of [flagged, encodeBundle({ ek }).slice(0, 64), stray])
      expect(code(() => decodeBundle(b))).toBe('bad_bundle');
  });

  it('refuses to encode a key that is not 32 bytes', () => {
    expect(code(() => encodeBundle({ ek: new Uint8Array(31) }))).toBe('bad_bundle');
    expect(code(() => encodeBundle({ ek, hk: new Uint8Array(33) }))).toBe('bad_bundle');
  });
});

describe('sealBundle / openBundle', () => {
  const keys = generateUserKeys();
  const bundle = { ek: randomBytes(32), hk: randomBytes(32) };
  const sk = keys.uek.secretKey;

  it('throws untrusted_recipient for another UMK, a tampered uekPub or an untrusted UMK', () => {
    const ok = recipient(keys, carol, 'pinned');
    const tampered = { ...ok, uekPub: generateUserKeys().uek.publicKey };
    const otherUmk = { ...ok, umkPub: generateUserKeys().umk.publicKey };
    const untrusted = recipient(keys, carol, 'untrusted');
    for (const r of [tampered, otherUmk, untrusted, { ...ok, ...dave }])
      expect(code(() => sealBundle(r, SPACE, 3, bundle))).toBe('untrusted_recipient');
  });

  it('seals to a pinned or verified UEK; only the right info opens it', () => {
    for (const trust of ['pinned', 'verified'] as const) {
      const sealed = sealBundle(recipient(keys, carol, trust), SPACE, 3, bundle);
      const payload = {
        kind: 'epoch',
        epoch: 3,
        sealed: [{ ...carol, role: 'member', ...sealed }],
      };
      expect(parseKeyringPayload(payload, 'k_pub').kind).toBe('epoch');
      expect(openBundle(sk, SPACE, 3, carol, sealed)).toEqual(bundle);
      expect(code(() => openBundle(sk, SPACE, 4, carol, sealed))).toBe('hpke');
      expect(code(() => openBundle(sk, SPACE, 3, dave, sealed))).toBe('hpke');
    }
  });

  it('rejects a sealed bundle that is not base64url', () => {
    const sealed = sealBundle(recipient(keys, carol, 'pinned'), SPACE, 3, bundle);
    expect(code(() => openBundle(sk, SPACE, 3, carol, { ...sealed, ct: '*' }))).toBe('bad_bundle');
  });
});

describe('stateAtNext', () => {
  const s0 = state(4, admin(alice), admin(bob), member(carol, 2));

  it('applies add / remove and moves to e+1 without touching the input', () => {
    const changes = [op('add', member(dave, 5)), op('remove', member(carol))];
    const { state: next, skipped } = stateAtNext(s0, changes, NONE);
    expect(sorted(next)).toEqual([admin(alice), admin(bob), member(dave, 5)]);
    expect([next.epoch, skipped]).toEqual([5, []]);
    expect(s0.members.size).toBe(3);
  });

  it('keeps only the last role change per target in (author_device_id, dev_seq) order', () => {
    const late = change(bob, DEV_B, 1, admin(carol));
    const early = change(alice, DEV_A, 9, member(carol));
    const { state: next } = stateAtNext(s0, [], roles(late, early));
    expect(next.members.get(memberKey(carol))).toEqual(admin(carol, 2));
  });

  it('skips a role change whose target the transition removed', () => {
    const demote = change(alice, DEV_A, 1, member(bob));
    const next = stateAtNext(s0, [op('remove', admin(bob))], roles(demote));
    expect([next.state.members.has(memberKey(bob)), next.skipped]).toEqual([false, [demote]]);
  });

  it('mutual demotion of the only two admins keeps the first in order', () => {
    const first = change(alice, DEV_A, 1, member(bob));
    const second = change(bob, DEV_B, 1, member(alice));
    const next = stateAtNext(s0, [], roles(second, first));
    expect(sorted(next.state).map((m) => m.role)).toEqual(['admin', 'member', 'member']);
    expect(next.skipped).toEqual([second]);
  });

  it('skips a last-admin self-demotion, applying promotions first', () => {
    const solo = state(1, admin(alice), member(bob));
    const self = change(alice, DEV_A, 1, member(alice));
    expect(stateAtNext(solo, [], roles(self)).skipped).toEqual([self]);
    const promote = change(alice, DEV_A, 2, admin(bob));
    const both = stateAtNext(solo, [], roles(self, promote));
    expect([sorted(both.state), both.skipped]).toEqual([[member(alice), admin(bob)], []]);
  });

  it('clears historyFrom for a member upgraded by a covered key_share', () => {
    const payload = { kind: 'key_share', ...carol, enc: ENC, ct: CT } as const;
    const share = { author: alice, authorDeviceId: DEV_A, devSeq: 3, payload };
    const { state: next } = stateAtNext(s0, [], { roleChanges: [], keyShares: [share] });
    expect(next.members.get(memberKey(carol))).toStrictEqual(member(carol));
  });

  it('asserts its preconditions', () => {
    const byMember = change(carol, DEV_A, 1, admin(carol));
    const withHistory = change(alice, DEV_A, 1, admin(carol, 0));
    const badDevice = change(alice, 'device-1', 1, admin(carol));
    for (const c of [byMember, withHistory, badDevice])
      expect(code(() => stateAtNext(s0, [], roles(c)))).toBe('precondition');
    expect(code(() => stateAtNext(s0, [op('role', admin(carol))], NONE))).toBe('precondition');
  });
});

describe('validateTransition', () => {
  const s0 = state(4, admin(alice), member(bob), member(carol));

  it('accepts a valid add and returns the state at e+1', () => {
    const { parent, t } = build(s0, [op('add', member(dave, 5))]);
    const v = validateTransition(s0, parent, t);
    expect(v.valid && sorted(v.state)).toEqual([...sorted(s0), member(dave, 5)]);
  });

  it('rejects a transition from a non-admin or a non-member as author_not_admin', () => {
    for (const by of [bob, dave]) {
      const { parent, t } = build(s0, [op('add', member(dave))], by);
      expect(reason(s0, parent, t)).toBe('author_not_admin');
    }
  });

  it('removed member: no C in the state, a sealed list with C fails, C cannot open the others', () => {
    const { parent, t } = build(s0, [op('remove', member(carol))]);
    const v = validateTransition(s0, parent, t);
    expect(v.valid && v.state.members.has(memberKey(carol))).toBe(false);
    t.epochRecord.payload.sealed.push({ ...member(carol), enc: ENC, ct: CT });
    expect(reason(s0, parent, t)).toBe('sealed_mismatch');

    const [bobKeys, carolSk] = [generateUserKeys(), generateUserKeys().uek.secretKey];
    const sealed = sealBundle(recipient(bobKeys, bob, 'verified'), SPACE, 5, { ek: t.ek });
    expect(code(() => openBundle(carolSk, SPACE, 5, carol, sealed))).toBe('hpke');
    expect(code(() => openBundle(carolSk, SPACE, 5, bob, sealed))).toBe('hpke');
  });

  const others = ['erin', 'frank', 'grace'].map((n) => member(u(n)));
  const six = state(4, admin(alice), member(bob), member(carol), ...others);
  const badChanges: [string, K.KeyringState, K.MembershipPayload[], string][] = [
    ['remove own author', s0, [op('remove', admin(alice))], 'remove_own_author'],
    ['add existing member', s0, [op('add', member(bob))], 'add_existing_member'],
    ['remove non-member', s0, [op('remove', member(dave))], 'remove_non_member'],
    ['same user twice', s0, [op('remove', member(bob)), op('add', member(bob))], 'duplicate_user'],
    ['remove with a wrong role', s0, [op('remove', admin(bob))], 'remove_role_mismatch'],
    ['remove with historyFrom', s0, [op('remove', member(bob, 0))], 'remove_history_from'],
    ['7 users', six, [op('add', member(dave))], 'too_many_members'],
  ];

  it.each(badChanges)('%s → invalid', (_name, s, changes, expected) => {
    const { parent, t } = build(s, changes);
    expect(reason(s, parent, t)).toBe(expected);
  });

  const editList =
    (edit: (ms: K.Member[]) => K.Member[]): Flip =>
    (t) => {
      const list = t.records.find((r) => r.payload.kind === 'member_list');
      if (list?.payload.kind === 'member_list') list.payload.members = edit(list.payload.members);
    };
  const extraList: Flip = (t) =>
    t.records.push({ ...r0(t), payload: { kind: 'member_list', members: [] } });
  const add = [op('add', member(dave, 5))];
  const rm = [op('remove', member(bob))];
  const none: K.MembershipPayload[] = [];

  const flips = (expected: string, base: K.MembershipPayload[], rows: [string, Flip][]) => {
    it.each(rows)(`%s → ${expected} (base is valid)`, (_name, flip) => {
      const { parent, t } = build(s0, structuredClone(base));
      expect(reason(s0, parent, t)).toBe('valid');
      flip(t);
      expect(reason(s0, parent, t)).toBe(expected);
    });
  };
  flips('bad_action', rm, [['role action inside', (t) => (r0(t).payload.action = 'role')]]);
  flips('member_list_missing', add, [['no member_list', (t) => t.records.pop()]]);
  flips('member_list_extra', rm, [['member_list without an add', extraList]]);
  flips('member_list_extra', add, [['two member_lists', extraList]]);
  flips('member_list_mismatch', add, [
    ['member_list role', editList((ms) => ms.map((m) => ({ ...m, role: 'admin' })))],
    ['member_list historyFrom', editList((ms) => ms.map((m) => ({ ...m, historyFrom: 0 })))],
    ['member_list duplicate', editList(([, x, ...ms]) => [x!, x!, ...ms])],
  ]);
  flips('sealed_mismatch', none, [
    ['sealed missing a member', (t) => sealedOf(t).pop()],
    ['sealed extra recipient', (t) => sealedOf(t).push({ ...sealedOf(t)[0]!, ...dave })],
    ['sealed wrong role', (t) => (sealedOf(t)[1]!.role = 'admin')],
  ]);
  flips('epoch_mismatch', none, [
    ['inner epoch ≠ envelope', (t) => (ep(t).payload.epoch = 6)],
    ['epoch ≠ e+1', toEpoch(6)],
  ]);
  flips('keyring_head_mismatch', none, [['wrong keyringHead', otherHead]]);
  flips('not_in_transition', rm, [
    ['membership after the epoch record', (t) => (h0(t).devSeq = 9)],
    ['membership from another device', (t) => (h0(t).authorDeviceId = DEV_B)],
    ['membership at another epoch', (t) => (h0(t).epoch = 4)],
    ['membership in another space', (t) => (h0(t).spaceId = DEV_A)],
    ['membership under another key', (t) => (r0(t).key = randomBytes(32))],
    ['epoch record not under K_pub', (t) => (ep(t).key = t.ek)],
  ]);

  it('keeps an admin: a covered demotion of the author is skipped when it would leave none', () => {
    const two = state(4, admin(alice), admin(bob), member(carol));
    const demoteAlice = change(bob, DEV_B, 1, member(alice));
    const { parent, t } = build(two, [op('remove', admin(bob))], alice, roles(demoteAlice));
    const v = validateTransition(two, parent, t);
    expect(v.valid && sorted(v.state)).toEqual([admin(alice), member(carol)]);
    expect(v.valid && v.skipped).toEqual([demoteAlice]);
  });
});

describe('validateGenesis', () => {
  const genesis = (changes = [op('add', admin(alice))]) =>
    build(emptyKeyringState(), changes, alice).t;

  it('accepts the creator as the one admin at epoch 0', () => {
    const v = validateGenesis(genesis());
    expect(v.valid && [v.state.epoch, sorted(v.state)]).toEqual([0, [admin(alice)]]);
  });

  const changes: [string, K.MembershipPayload[], string][] = [
    ['two adds', [op('add', admin(alice)), op('add', member(bob))], 'genesis_not_creator'],
    ["another user's add", [op('add', admin(bob))], 'genesis_not_creator'],
    ['role member', [op('add', member(alice))], 'no_admin'],
    ['a remove', [op('remove', admin(alice))], 'remove_own_author'],
  ];
  it.each(changes)('rejects %s', (_name, c, expected) => {
    expect(verdictOf(validateGenesis(genesis(c)))).toBe(expected);
  });

  const flips: [string, Flip, string][] = [
    ['non-null keyringHead', otherHead, 'keyring_head_mismatch'],
    ['epoch 1', toEpoch(1), 'epoch_mismatch'],
    [
      'an extra sealed user',
      (t) => sealedOf(t).push({ ...sealedOf(t)[0]!, ...bob }),
      'sealed_mismatch',
    ],
    ['membership from another device', (t) => (h0(t).authorDeviceId = DEV_B), 'not_in_transition'],
  ];
  it.each(flips)('rejects %s', (_name, flip, expected) => {
    const t = genesis();
    flip(t);
    expect(verdictOf(validateGenesis(t))).toBe(expected);
  });
});
