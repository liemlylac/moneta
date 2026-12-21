import { base64url, fromBase64url } from './dpop.js';
import { text } from './encoding.js';
import { openKey, sealKey, spaceKeyInfo } from './hpke.js';
import { uekBindingCodec, verifyObject, type UserRef } from './identity.js';
import { hkdf } from './kdf.js';
import { keyringHeadOf, RecordError } from './records.js';
import type { ChainLink, KeyringHead, RecordHeader, UmkTrust } from './records.js';

export type Role = 'admin' | 'member';
export type KeyClass = 'k_pub' | 'ek' | 'hk';
export type Member = UserRef & { role: Role; historyFrom?: number };
export type MembershipPayload = Member & { kind: 'membership'; action: 'add' | 'remove' | 'role' };
export type SealedBundle = { enc: string; ct: string };
export type SealedEntry = UserRef & SealedBundle & { role: Role };
export type EpochPayload = { kind: 'epoch'; epoch: number; sealed: SealedEntry[] };
export type KeySharePayload = UserRef & SealedBundle & { kind: 'key_share' };
export type MemberListPayload = { kind: 'member_list'; members: Member[] };
export type KeyringPayload = MembershipPayload | EpochPayload | KeySharePayload | MemberListPayload;

export type KeyringErrorCode = 'untrusted_recipient' | 'bad_bundle' | 'precondition';

export class KeyringError extends Error {
  override readonly name = 'KeyringError';
  constructor(readonly code: KeyringErrorCode) {
    super(`keyring: ${code}`);
  }
}

const ENC_BYTES = 32;
const SEALED_CT_BYTES = 81;
// key_share ct = list({ epoch, bundle }) + tag: 16 + 4 + 85·n (crypto-spec § Keyring and epochs).
const SHARE_ITEM_BYTES = 85;
const SHARE_FIXED_BYTES = 20;
export const MAX_MEMBERS = 6;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const bad = (): never => {
  throw new RecordError('bad_payload');
};
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
function exactKeys(v: unknown, required: string[], optional: string[] = []) {
  if (!isObject(v)) return bad();
  const keys = Object.keys(v);
  const known = (k: string) => required.includes(k) || optional.includes(k);
  if (!required.every((k) => Object.hasOwn(v, k)) || !keys.every(known)) bad();
  return v;
}

const count = (v: unknown): number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : bad();
const role = (v: unknown): Role => (v === 'admin' || v === 'member' ? v : bad());
function bytes(v: unknown, valid: (length: number) => boolean): string {
  if (typeof v !== 'string') return bad();
  const decoded = fromBase64url(v);
  if (decoded === undefined || base64url(decoded) !== v || !valid(decoded.length)) bad();
  return v;
}

// identity.ts owns the canonical user_id / server_name check.
const validUser = (ref: UserRef) =>
  uekBindingCodec.valid({ ...ref, uekPub: new Uint8Array(ENC_BYTES) });

function user(o: Record<string, unknown>): UserRef {
  const { userId, serverName } = o;
  if (typeof userId !== 'string' || typeof serverName !== 'string') return bad();
  return validUser({ userId, serverName }) ? { userId, serverName } : bad();
}

export const memberKey = ({ userId, serverName }: UserRef): string => `${userId} ${serverName}`;
const distinct = (items: readonly UserRef[]) => new Set(items.map(memberKey)).size === items.length;
const unique = <T extends UserRef>(items: T[]): T[] => (distinct(items) ? items : bad());
function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : bad();
}

function member(v: unknown): Member {
  const o = exactKeys(v, ['userId', 'serverName', 'role'], ['historyFrom']);
  const m: Member = { ...user(o), role: role(o.role) };
  if (o.historyFrom !== undefined) m.historyFrom = count(o.historyFrom);
  return m;
}

const action = (v: unknown) => (v === 'add' || v === 'remove' || v === 'role' ? v : bad());
const PARSERS: Record<KeyringPayload['kind'], (v: unknown) => KeyringPayload> = {
  membership: (v) => {
    const o = exactKeys(v, ['kind', 'userId', 'serverName', 'action', 'role'], ['historyFrom']);
    const { kind: _kind, action: a, ...m } = o;
    return { kind: 'membership', action: action(a), ...member(m) };
  },
  epoch: (v) => {
    const o = exactKeys(v, ['kind', 'epoch', 'sealed']);
    const sealed = list(o.sealed).map((s) => {
      const e = exactKeys(s, ['userId', 'serverName', 'role', 'enc', 'ct']);
      const enc = bytes(e.enc, (n) => n === ENC_BYTES);
      return { ...user(e), role: role(e.role), enc, ct: bytes(e.ct, (n) => n === SEALED_CT_BYTES) };
    });
    return { kind: 'epoch', epoch: count(o.epoch), sealed: unique(sealed) };
  },
  key_share: (v) => {
    const o = exactKeys(v, ['kind', 'userId', 'serverName', 'enc', 'ct']);
    const items = (n: number) =>
      n > SHARE_FIXED_BYTES && (n - SHARE_FIXED_BYTES) % SHARE_ITEM_BYTES === 0;
    const enc = bytes(o.enc, (n) => n === ENC_BYTES);
    return { kind: 'key_share', ...user(o), enc, ct: bytes(o.ct, items) };
  },
  member_list: (v) => {
    const o = exactKeys(v, ['kind', 'members']);
    return { kind: 'member_list', members: unique(list(o.members).map(member)) };
  },
};

// Only `epoch` payloads live under K_pub, and never under EK / HK (crypto-spec § Keyring and epochs).
export function parseKeyringPayload(value: unknown, keyClass: KeyClass): KeyringPayload {
  const kind = isObject(value) ? value.kind : undefined;
  if (kind !== 'membership' && kind !== 'epoch' && kind !== 'key_share' && kind !== 'member_list')
    return bad();
  if ((kind === 'epoch') !== (keyClass === 'k_pub')) bad();
  return PARSERS[kind](value);
}

export function kPub(spaceId: string): Uint8Array {
  if (!UUID.test(spaceId)) throw new RecordError('malformed');
  return hkdf(text(spaceId), 'moneta:keyring-public:v2');
}

export type Bundle = { ek: Uint8Array; hk?: Uint8Array };
const BUNDLE_BYTES = 65;
const HK_PRESENT = 0x01;

export function encodeBundle({ ek, hk }: Bundle): Uint8Array {
  if (ek.length !== 32 || (hk !== undefined && hk.length !== 32))
    throw new KeyringError('bad_bundle');
  const out = new Uint8Array(BUNDLE_BYTES);
  out[0] = hk === undefined ? 0 : HK_PRESENT;
  out.set(ek, 1);
  if (hk !== undefined) out.set(hk, 33);
  return out;
}

export function decodeBundle(bundle: Uint8Array): Bundle {
  const flags = bundle[0];
  const hk = bundle.slice(33);
  const valid =
    bundle.length === BUNDLE_BYTES &&
    (flags === HK_PRESENT || (flags === 0 && hk.every((b) => b === 0)));
  if (!valid) throw new KeyringError('bad_bundle');
  const ek = bundle.slice(1, 33);
  return flags === HK_PRESENT ? { ek, hk } : { ek };
}

export type BundleRecipient = UserRef & {
  uekPub: Uint8Array;
  uekBindingSig: Uint8Array;
  umkPub: Uint8Array;
  trust: UmkTrust;
};

const infoFor = (spaceId: string, epoch: number, { userId, serverName }: UserRef) =>
  spaceKeyInfo({ spaceId, epoch, userId, serverName });

// INVARIANT #13: only to a UEK signed by a pinned or verified UMK.
export function sealBundle(
  recipient: BundleRecipient,
  spaceId: string,
  epoch: number,
  bundle: Bundle,
): SealedBundle {
  const { userId, serverName, uekPub, uekBindingSig, umkPub, trust } = recipient;
  const binding = { userId, serverName, uekPub };
  const signed = verifyObject(uekBindingCodec, binding, uekBindingSig, umkPub).ok;
  if (!signed || (trust !== 'pinned' && trust !== 'verified'))
    throw new KeyringError('untrusted_recipient');
  const sealed = sealKey(uekPub, infoFor(spaceId, epoch, recipient), encodeBundle(bundle));
  return { enc: base64url(sealed.enc), ct: base64url(sealed.ciphertext) };
}

export function openBundle(
  uekSecret: Uint8Array,
  spaceId: string,
  epoch: number,
  recipient: UserRef,
  { enc, ct }: SealedBundle,
): Bundle {
  const encBytes = fromBase64url(enc);
  const ctBytes = fromBase64url(ct);
  if (encBytes === undefined || ctBytes === undefined) throw new KeyringError('bad_bundle');
  return decodeBundle(openKey(uekSecret, infoFor(spaceId, epoch, recipient), encBytes, ctBytes));
}

export type KeyringState = { epoch: number; members: ReadonlyMap<string, Member> };

// Genesis is judged against this state: e = -1, so e+1 = 0.
export const emptyKeyringState = (): KeyringState => ({ epoch: -1, members: new Map() });

export type CoveredRecord<P> = {
  author: UserRef;
  authorDeviceId: string;
  devSeq: number;
  payload: P;
};
type RoleChange = CoveredRecord<MembershipPayload>;
export type Covered = { roleChanges: RoleChange[]; keyShares: CoveredRecord<KeySharePayload>[] };
export type NextState = { state: KeyringState; skipped: RoleChange[] };

const isAdmin = (state: KeyringState, ref: UserRef) =>
  state.members.get(memberKey(ref))?.role === 'admin';

// Precondition: the caller drops a covered record whose author is not an admin at e (W10 / W14)
// and a role change carrying historyFrom (W14); breaking it is a caller bug.
function assertCovered(stateAtE: KeyringState, { roleChanges, keyShares }: Covered): void {
  const authored = [...roleChanges, ...keyShares].every(
    (r) =>
      isAdmin(stateAtE, r.author) && UUID.test(r.authorDeviceId) && Number.isSafeInteger(r.devSeq),
  );
  const roleOnly = roleChanges.every(
    ({ payload: p }) => p.action === 'role' && p.historyFrom === undefined,
  );
  if (!authored || !roleOnly) throw new KeyringError('precondition');
}

// UUIDs are ASCII, so code-unit order is the bytewise order of their canonical text.
const compare = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
const ascending = (a: CoveredRecord<unknown>, b: CoveredRecord<unknown>) =>
  compare(a.authorDeviceId, b.authorDeviceId) || a.devSeq - b.devSeq;

// crypto-spec § Epoch transitions, "state at e+1": the one definition.
export function stateAtNext(
  stateAtE: KeyringState,
  transition: readonly MembershipPayload[],
  covered: Covered,
): NextState {
  assertCovered(stateAtE, covered);
  const members = new Map(stateAtE.members);
  for (const { kind: _k, action: a, ...m } of transition) {
    if (a === 'add') members.set(memberKey(m), m);
    else if (a === 'remove') members.delete(memberKey(m));
    else throw new KeyringError('precondition');
  }

  const last = new Map<string, RoleChange>();
  for (const change of [...covered.roleChanges].sort(ascending))
    last.set(memberKey(change.payload), change);
  const surviving = [...last.values()].sort(ascending);
  const roleOf = (c: RoleChange) => members.get(memberKey(c.payload))?.role;
  const skipped = surviving.filter((c) => roleOf(c) === undefined);
  const promotions = surviving.filter((c) => roleOf(c) === 'member' && c.payload.role === 'admin');
  const demotions = surviving.filter((c) => roleOf(c) === 'admin' && c.payload.role === 'member');
  const setRole = (c: RoleChange) => {
    const key = memberKey(c.payload);
    const m = members.get(key);
    if (m !== undefined) members.set(key, { ...m, role: c.payload.role });
  };
  for (const p of promotions) setRole(p);
  for (const d of demotions) {
    const admins = [...members.values()].filter((m) => m.role === 'admin').length;
    if (admins > 1) setRole(d);
    else skipped.push(d);
  }

  for (const { payload } of covered.keyShares) {
    const key = memberKey(payload);
    const m = members.get(key);
    if (m === undefined) continue;
    const { historyFrom: _upgraded, ...full } = m;
    members.set(key, full);
  }
  return { state: { epoch: stateAtE.epoch + 1, members }, skipped: skipped.sort(ascending) };
}

export type OpenedKeyringRecord<P> = { header: RecordHeader; payload: P; key: Uint8Array };
export type EpochRecord = OpenedKeyringRecord<EpochPayload> & { keyringHead: KeyringHead | null };
export type GenesisTransition = {
  author: UserRef; // verified owner of the epoch record's author device
  epochRecord: EpochRecord;
  ek: Uint8Array;
  records: OpenedKeyringRecord<MembershipPayload | MemberListPayload>[];
};
export type Transition = GenesisTransition & { covered: Covered };

export type TransitionInvalidReason =
  | 'author_not_admin'
  | 'epoch_mismatch'
  | 'keyring_head_mismatch'
  | 'not_in_transition'
  | 'bad_action'
  | 'duplicate_user'
  | 'remove_own_author'
  | 'add_existing_member'
  | 'remove_non_member'
  | 'remove_role_mismatch'
  | 'remove_history_from'
  | 'genesis_not_creator'
  | 'no_admin'
  | 'too_many_members'
  | 'member_list_missing'
  | 'member_list_extra'
  | 'member_list_mismatch'
  | 'sealed_mismatch';

export type TransitionVerdict =
  | { valid: true; state: KeyringState; skipped: RoleChange[] }
  | { valid: false; reason: TransitionInvalidReason };

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

const sameHead = (a: KeyringHead | null, b: KeyringHead | null) =>
  a === null || b === null
    ? a === b
    : a.recordId === b.recordId && a.version === b.version && a.hash === b.hash;

// Absent historyFrom = full history; values compare exactly, so 0 is not the same as absent.
const sameMembers = (state: KeyringState, entries: readonly Member[], withHistory: boolean) =>
  entries.length === state.members.size &&
  distinct(entries) &&
  entries.every((e) => {
    const m = state.members.get(memberKey(e));
    return m?.role === e.role && (!withHistory || m.historyFrom === e.historyFrom);
  });

const invalid = (reason: TransitionInvalidReason) => ({ valid: false, reason }) as const;

function judge(
  stateAtE: KeyringState,
  head: KeyringHead | null,
  t: GenesisTransition,
  mode: { genesis: true } | { genesis: false; covered: Covered },
): TransitionVerdict {
  const { author, epochRecord, ek, records } = t;
  const e = epochRecord.header;
  if (!mode.genesis && !isAdmin(stateAtE, author)) return invalid('author_not_admin');
  if (e.epoch !== stateAtE.epoch + 1 || epochRecord.payload.epoch !== e.epoch)
    return invalid('epoch_mismatch');
  if (!sameHead(epochRecord.keyringHead, head)) return invalid('keyring_head_mismatch');
  const belongs = (h: RecordHeader, key: Uint8Array) =>
    h.spaceId === e.spaceId &&
    h.epoch === e.epoch &&
    h.authorDeviceId === e.authorDeviceId &&
    h.devSeq < e.devSeq &&
    sameBytes(key, ek);
  const inTransition = records.every((r) => belongs(r.header, r.key));
  if (!inTransition || !sameBytes(epochRecord.key, kPub(e.spaceId)))
    return invalid('not_in_transition');

  const changes: MembershipPayload[] = [];
  const lists: MemberListPayload[] = [];
  for (const { payload: p } of records) {
    if (p.kind === 'member_list') lists.push(p);
    else if (p.action !== 'role') changes.push(p);
    else return invalid('bad_action');
  }
  if (!distinct(changes)) return invalid('duplicate_user');
  for (const c of changes) {
    const current = stateAtE.members.get(memberKey(c));
    if (c.action === 'add' && current !== undefined) return invalid('add_existing_member');
    if (c.action === 'remove') {
      if (memberKey(c) === memberKey(author)) return invalid('remove_own_author');
      if (current === undefined) return invalid('remove_non_member');
      if (c.role !== current.role) return invalid('remove_role_mismatch');
      if (c.historyFrom !== undefined) return invalid('remove_history_from');
    }
  }
  const [first, ...more] = changes;
  const creatorOnly = first?.action === 'add' && memberKey(first) === memberKey(author);
  if (mode.genesis && (!creatorOnly || more.length > 0)) return invalid('genesis_not_creator');

  const covered = mode.genesis ? { roleChanges: [], keyShares: [] } : mode.covered;
  const next = stateAtNext(stateAtE, changes, covered);
  const { state } = next;
  if (![...state.members.values()].some((m) => m.role === 'admin')) return invalid('no_admin');
  if (state.members.size > MAX_MEMBERS) return invalid('too_many_members');
  const adds = changes.some((c) => c.action === 'add');
  const [list, ...extra] = lists;
  if (extra.length > 0 || (!adds && list !== undefined)) return invalid('member_list_extra');
  if (adds && list === undefined) return invalid('member_list_missing');
  if (list !== undefined && !sameMembers(state, list.members, true))
    return invalid('member_list_mismatch');
  if (!sameMembers(state, epochRecord.payload.sealed, false)) return invalid('sealed_mismatch');
  return { valid: true, ...next };
}

// All or nothing (crypto-spec § Epoch transitions, W10); `parent` is the applied `epoch` record of e.
export function validateTransition(
  stateAtE: KeyringState,
  parent: ChainLink,
  t: Transition,
): TransitionVerdict {
  return judge(stateAtE, keyringHeadOf(parent), t, { genesis: false, covered: t.covered });
}

// crypto-spec § Genesis: requirement-6 rules against an empty state, minus the author-is-admin check.
export function validateGenesis(t: GenesisTransition): TransitionVerdict {
  return judge(emptyKeyringState(), null, t, { genesis: true });
}
