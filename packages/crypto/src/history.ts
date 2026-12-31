import { v7 as uuidv7 } from 'uuid';
import { base64url, fromBase64url } from './dpop.js';
import { TAG_LENGTH } from './aead.js';
import { EncodingError, list, lp, pad, text, uint, unpad } from './encoding.js';
import { HpkeError, openBase, openKey, sealBase, sealKey } from './hpke.js';
import { uekBindingCodec, verifyObject, type UserRef } from './identity.js';
import { label } from './kdf.js';
import * as K from './keyring.js';
import * as W from './keyring-writer.js';
import * as R from './records.js';

type RefusedWrite =
  | 'not_admin'
  | 'not_from_join'
  | 'from_join_admin'
  | 'not_inviter'
  | 'unconfirmed_view'
  | 'blocked_sync'
  | 'cut_regression'
  | 'too_large'
  | 'incomplete_keys'
  | 'untrusted_recipient';
export type HistoryErrorCode = RefusedWrite | 'no_hk' | 'bad_share' | 'bad_amount' | 'bad_payload';

export class HistoryError extends Error {
  override readonly name = 'HistoryError';
  constructor(readonly code: HistoryErrorCode) {
    super(`history: ${code}`);
  }
}

export type Money = { currency: string; amount: number };
export type WalletMeta = { recordId: string; name: string; baseCurrency: string };
export type Category = { recordId: string; name: string; icon?: string; color?: string };
export type Budget = Money & {
  recordId: string;
  categoryId?: string;
  period: 'weekly' | 'monthly';
};
export type SnapshotConfig = {
  walletMeta?: WalletMeta;
  categories: Category[];
  budgets: Budget[];
};
export type Admission = UserRef & { historyFrom: number; admissionHash: string };
export type OpeningSnapshotPayload = Admission & {
  kind: 'opening_snapshot';
  balanceSealVersion: 2;
  sealedBalances: (UserRef & K.SealedBundle)[];
  config: SnapshotConfig;
  configStale: boolean;
  cut: Record<string, number>;
  coveredIds: string[];
  coveredIdsComplete: boolean;
};
export type HistoryView = W.StandaloneView & { hk?: Uint8Array | undefined }; // current epoch

const fail = (code: HistoryErrorCode): never => {
  throw new HistoryError(code);
};
const memberOf = (state: K.KeyringState, user: UserRef) => state.members.get(K.memberKey(user));
const requireAdmin = (state: K.KeyringState, user: UserRef) => {
  if (memberOf(state, user)?.role !== 'admin') fail('not_admin');
};

// D18: pre-join for a from-join member admitted after the record's first epoch; a superseded
// record's re-write also for one admitted at that epoch (crypto-spec § Concurrent transitions).
// originEpoch is version 1's: undefined when the writer holds neither its row nor its stub.
export function editKeyClass(
  state: K.KeyringState,
  originEpoch: number | undefined,
  superseded = false,
) {
  const preJoin = (from: number) =>
    originEpoch === undefined || originEpoch < from || (superseded && originEpoch === from);
  const joins = [...state.members.values()].flatMap((m) => m.historyFrom ?? []);
  return joins.some(preJoin) ? 'hk' : 'ek';
}

type Planned = { recordId: string; version: number; schemaVersion: number; payload: unknown };
type Keyed = Planned & { key: Uint8Array; deleted?: boolean };
const fresh = (schemaVersion: number, payload: unknown, key: Uint8Array): Keyed => ({
  ...{ recordId: uuidv7(), version: 1, schemaVersion, payload, key },
});

function innerOf(
  writer: W.Writer,
  view: HistoryView,
  devSeq: number,
  payload: unknown,
  deleted: boolean,
): R.RecordInner {
  const own = devSeq > 1 ? { [writer.deviceId]: devSeq - 1 } : {};
  const keyringHead = R.keyringHeadOf(view.parent);
  return { payload, deleted, seen: { ...view.seen, ...own }, keyringHead };
}

async function writeChain(writer: W.Writer, view: HistoryView, planned: Keyed[]): Promise<W.Built> {
  let counters = view.counters;
  const records: R.RecordEnvelope[] = [];
  for (const { payload, key, deleted = false, ...id } of planned) {
    const devSeq = counters.devSeq + 1;
    const inner = innerOf(writer, view, devSeq, payload, deleted);
    const header = { ...id, spaceId: view.spaceId, epoch: view.state.epoch, devSeq };
    const sealed = { ...header, authorDeviceId: writer.deviceId, prevHash: counters.prevHash };
    const record = await R.encryptRecord(sealed, inner, key, writer.store);
    const link = R.chainLinkOf(record);
    counters = { devSeq, prevHash: R.recordHash(link, link.nonce, link.ciphertextHash) };
    records.push(record);
  }
  return { records, counters };
}

const safe = (n: unknown): number =>
  typeof n === 'number' && Number.isSafeInteger(n) ? n : fail('bad_amount');
const currency = (c: unknown): string =>
  typeof c === 'string' && /^[A-Z]{3}$/.test(c) ? c : fail('bad_amount');

// Every Money crossing this module is checked here: integer minor units, ISO-style currency.
function totals(items: readonly Money[]): Map<string, bigint> {
  const out = new Map<string, bigint>();
  for (const { currency: c, amount } of items)
    out.set(currency(c), (out.get(c) ?? 0n) + BigInt(safe(amount)));
  return out;
}

// One formula for both views: full history passes every live transaction, a from-join member its
// opening snapshot and the transactions it counts.
export function balanceOf(parts: {
  snapshot?: readonly Money[];
  transactions: readonly Money[];
}): Map<string, bigint> {
  return totals([...(parts.snapshot ?? []), ...parts.transactions]);
}

const EK_ONLY = new Set(['opening_snapshot', 'linked_chat', 'checkpoint']);

export type Edit = Planned & {
  kind: string;
  deleted: boolean;
  originEpoch: number | undefined;
  superseded?: boolean;
};

// Only the new version is written; a pre-join one goes under HK and never falls back to EK.
export async function buildEdit(writer: W.Writer, view: HistoryView, edit: Edit): Promise<W.Built> {
  const { kind, originEpoch, superseded, deleted, ...version } = edit;
  const { payload } = version;
  const named: unknown =
    typeof payload === 'object' && payload !== null && Reflect.get(payload, 'kind');
  if (deleted ? payload !== null : named !== kind) fail('bad_payload');
  const ek = EK_ONLY.has(kind) || editKeyClass(view.state, originEpoch, superseded) === 'ek';
  const key = ek ? view.ek : (view.hk ?? fail('no_hk'));
  return writeChain(writer, view, [{ ...version, key, deleted }]);
}

// A deletion purged after 90 days would leave a from-join member's new device on a stale snapshot.
export const purgeHint = (state: K.KeyringState, deleted: boolean): boolean =>
  deleted && ![...state.members.values()].some((m) => m.historyFrom !== undefined);

const perCurrency = (items: readonly Money[]): Money[] =>
  totals(items).size === items.length
    ? items.map(({ currency: c, amount }) => ({ currency: c, amount }))
    : fail('bad_amount');

const SEAL_VERSION = 2;
const EMPTY = new Uint8Array(0);
const CAPS = { balances: 100, categories: 200, budgets: 100 };

type SnapshotAt = { spaceId: string; recordId: string; version: number };
const balanceInfo = (at: SnapshotAt, { userId, serverName }: UserRef) =>
  lp(
    label('moneta:opening-balance:v2'),
    text(at.spaceId),
    text(at.recordId),
    uint(at.version),
    uint(SEAL_VERSION),
    text(userId),
    text(serverName),
  );

function parseBalances(value: unknown): Money[] {
  if (!Array.isArray(value) || value.length > CAPS.balances) return fail('bad_amount');
  const items = value.map((item: unknown) => {
    if (typeof item !== 'object' || item === null || Object.keys(item).length !== 2)
      return fail('bad_amount');
    const { currency: c, amount } = item as Money;
    return { currency: c, amount };
  });
  return perCurrency(items);
}

// undefined = unknown marker, no entry for self or an entry that does not open: never a balance.
export function openBalances(
  uekSecret: Uint8Array,
  self: UserRef,
  at: SnapshotAt & { payload: OpeningSnapshotPayload },
): Money[] | undefined {
  const { balanceSealVersion, sealedBalances } = at.payload;
  const entry = sealedBalances.find((e) => K.memberKey(e) === K.memberKey(self));
  const enc = entry && fromBase64url(entry.enc);
  const ct = entry && fromBase64url(entry.ct);
  if ((balanceSealVersion as number) !== SEAL_VERSION || !enc || !ct) return undefined;
  try {
    const plain = unpad(openBase(uekSecret, balanceInfo(at, self), EMPTY, enc, ct));
    return parseBalances(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain)));
  } catch (error) {
    const unreadable = [HpkeError, EncodingError, HistoryError, SyntaxError, TypeError];
    if (unreadable.some((type) => error instanceof type)) return undefined;
    throw error;
  }
}

// The winning (LWW) copy of one record, its chain and write right verified. payload: what the
// caller opened (null = deletion); underHk: opened with HK, so a from-join member cannot.
export type Winner = {
  recordId: string;
  authorDeviceId: string;
  devSeq: number;
  epoch: number;
  payload?: unknown;
  underHk?: boolean;
  oldestHeldEpoch?: number; // lowest epoch of any held copy of the record, stubs included
};

const memberOpens = (w: Winner, historyFrom: number) =>
  w.payload !== undefined && w.underHk !== true && w.epoch >= historyFrom;

type Ledger =
  | (Money & { kind: 'transaction' })
  | (Omit<Category, 'recordId'> & { kind: 'category' })
  | (Omit<Budget, 'recordId'> & { kind: 'budget' })
  | (Omit<WalletMeta, 'recordId'> & { kind: 'wallet_meta' });
const LEDGER = new Set<unknown>(['transaction', 'category', 'budget', 'wallet_meta']);
const ledger = (payload: unknown): Ledger | undefined =>
  typeof payload === 'object' && payload !== null && LEDGER.has(Reflect.get(payload, 'kind'))
    ? (payload as Ledger)
    : undefined;

// Payloads are schema-validated by the caller. A later winner of the same id replaces the entry.
function applyConfig(base: SnapshotConfig | undefined, winners: readonly Winner[]): SnapshotConfig {
  let walletMeta = base?.walletMeta;
  const categories = new Map(base?.categories.map((c) => [c.recordId, c]));
  const budgets = new Map(base?.budgets.map((b) => [b.recordId, b]));
  for (const { recordId, payload } of [...winners].sort(byRecordId)) {
    categories.delete(recordId);
    budgets.delete(recordId);
    if (walletMeta?.recordId === recordId) walletMeta = undefined;
    const entry = ledger(payload);
    if (entry?.kind === 'category') {
      const { kind: _, ...fields } = entry;
      categories.set(recordId, { recordId, ...fields });
    } else if (entry?.kind === 'budget') {
      const { kind: _, ...fields } = entry;
      budgets.set(recordId, { recordId, ...fields });
    } else if (entry?.kind === 'wallet_meta') {
      const { kind: _, ...fields } = entry;
      walletMeta = { recordId, ...fields };
    }
  }
  const lists = { categories: [...categories.values()], budgets: [...budgets.values()] };
  return walletMeta ? { walletMeta, ...lists } : lists;
}

const byRecordId = (a: { recordId: string }, b: { recordId: string }) =>
  a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0;
const transactionsOf = (winners: readonly Winner[]) =>
  winners.flatMap((w) => {
    const entry = ledger(w.payload);
    return entry?.kind === 'transaction' ? [entry] : [];
  });

// What a version holds (spaces.md § Snapshot selection and cutoff, Contents).
export function snapshotContents(winners: readonly Winner[], historyFrom: number) {
  const covered = winners.filter(
    (w) => !memberOpens(w, historyFrom) && (!w.payload || ledger(w.payload) !== undefined),
  );
  const sums = balanceOf({ transactions: transactionsOf(covered) });
  const balances = [...sums]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([c, sum]) => ({ currency: c, amount: safe(Number(sum)) }));
  const coveredIds = covered
    .filter((w) => Math.min(w.epoch, w.oldestHeldEpoch ?? w.epoch) >= historyFrom)
    .map((w) => w.recordId)
    .sort();
  return { balances, config: applyConfig(undefined, covered), coveredIds };
}

export type HeldSeq = { authorDeviceId: string; devSeq: number; unread?: boolean };

// Per device, the highest dev_seq held without a gap above its purge floor; it stops before a
// pending_key or newer_format copy (unread).
export function snapshotCut(
  held: readonly HeldSeq[],
  floors: Readonly<Record<string, number>> = {},
): Record<string, number> {
  const seqs = new Map(Object.keys(floors).map((d) => [d, new Set<number>()]));
  const stops = new Map<string, number>();
  for (const { authorDeviceId: d, devSeq, unread } of held) {
    const mine = seqs.get(d) ?? new Set<number>();
    seqs.set(d, mine);
    if (unread) stops.set(d, Math.min(stops.get(d) ?? devSeq, devSeq));
    else mine.add(devSeq);
  }
  const cut: Record<string, number> = {};
  for (const [d, mine] of seqs) {
    let top = floors[d] ?? 0;
    while (mine.has(top + 1)) top += 1;
    top = Math.min(top, (stops.get(d) ?? Infinity) - 1);
    if (top > 0) cut[d] = top;
  }
  return cut;
}

// Confirmation rules 4 and 5; either one is why an admin writes the next version.
export function snapshotOutdated(
  snapshot: Pick<OpeningSnapshotPayload, 'historyFrom' | 'cut' | 'coveredIds'>,
  winners: readonly Winner[],
) {
  const listed = new Set(snapshot.coveredIds);
  const beyond = winners.filter((w) => w.devSeq > (snapshot.cut[w.authorDeviceId] ?? 0));
  const opens = (w: Winner) => memberOpens(w, snapshot.historyFrom);
  return {
    hiddenBeyondCut: beyond.some((w) => !opens(w)),
    listedBeyondCut: beyond.some((w) => opens(w) && listed.has(w.recordId)),
  };
}

export type VerifiedAdmission = Admission & {
  inviter: UserRef;
  authorDeviceId: string;
  devSeq: number;
  position: number;
};
export type SnapshotRecord = {
  recordId: string;
  version: number;
  epoch: number;
  author: UserRef;
  authorDeviceId: string;
  devSeq: number;
  state: K.KeyringState; // at the version's epoch
  payload?: OpeningSnapshotPayload | null; // absent: a stub or not opened
};
export type LiveSnapshot = SnapshotRecord & { payload: OpeningSnapshotPayload };

const fullAdmin = (state: K.KeyringState, user: UserRef) => {
  const member = memberOf(state, user);
  return member?.role === 'admin' && member.historyFrom === undefined;
};

export function fromJoinPosition(members: readonly UserRef[], member: UserRef): number {
  const compare = (a: string, b: string) => {
    const left = new TextEncoder().encode(a);
    const right = new TextEncoder().encode(b);
    for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
      if (left[i] !== right[i]) return (left[i] ?? 0) - (right[i] ?? 0);
    }
    return left.length - right.length;
  };
  const ordered = [...members].sort(
    (a, b) => compare(a.userId, b.userId) || compare(a.serverName, b.serverName),
  );
  const index = ordered.findIndex((candidate) => K.memberKey(candidate) === K.memberKey(member));
  return index < 0 ? 0 : index + 1;
}

export function acceptOpeningSnapshot(
  admission: VerifiedAdmission,
  records: readonly SnapshotRecord[],
): LiveSnapshot[] {
  const eligible = (r: SnapshotRecord): r is LiveSnapshot => {
    const p = r.payload;
    if (!p || r.epoch < admission.historyFrom || r.state.epoch !== r.epoch) return false;
    const bound =
      K.memberKey(p) === K.memberKey(admission) &&
      p.historyFrom === admission.historyFrom &&
      p.admissionHash === admission.admissionHash;
    if (!bound) return false;
    const inviterAdmin = memberOf(r.state, admission.inviter)?.role === 'admin';
    return r.version === 1
      ? r.authorDeviceId === admission.authorDeviceId &&
          r.devSeq === admission.devSeq + admission.position &&
          K.memberKey(r.author) === K.memberKey(admission.inviter) &&
          inviterAdmin
      : fullAdmin(r.state, r.author) ||
          (K.memberKey(r.author) === K.memberKey(admission.inviter) && inviterAdmin);
  };
  return records.filter(eligible).sort(byRecordId);
}

export type ViewIssue =
  | 'no_snapshot'
  | 'two_snapshots'
  | 'integrity_warning'
  | 'cut_not_held'
  | 'hidden_beyond_cut'
  | 'listed_beyond_cut'
  | 'ids_incomplete'
  | 'balances_unreadable';
export type WalletView = {
  balances: Map<string, bigint>;
  config: SnapshotConfig;
  balanceConfirmed: boolean;
  configConfirmed: boolean;
  issues: ViewIssue[];
};
export type ViewInput = {
  spaceId: string;
  uekSecret: Uint8Array;
  admission: VerifiedAdmission;
  snapshots: readonly SnapshotRecord[];
  winners: readonly Winner[]; // of every record in the space
  held: readonly HeldSeq[];
  floors?: Readonly<Record<string, number>>;
  warnings: readonly string[]; // warning ids shown for the space, badge forms included
};

// A from-join member's view. The amounts are shown either way; only the two flags confirm them.
export function walletView(input: ViewInput): WalletView {
  const { spaceId, uekSecret, admission, winners, warnings } = input;
  const live = acceptOpeningSnapshot(admission, input.snapshots);
  const [snapshot] = live;
  const payload = snapshot?.payload;
  const opening = snapshot && openBalances(uekSecret, admission, { spaceId, ...snapshot });
  const issues: ViewIssue[] = [];
  if (!snapshot) issues.push('no_snapshot');
  if (live.length > 1) issues.push('two_snapshots');
  if (warnings.some((w) => w === 'W5' || w === 'W23')) issues.push('integrity_warning');
  if (payload) {
    const held = snapshotCut(input.held, input.floors);
    if (Object.entries(payload.cut).some(([d, n]) => (held[d] ?? 0) < n))
      issues.push('cut_not_held');
    const outdated = snapshotOutdated(payload, winners);
    if (outdated.hiddenBeyondCut) issues.push('hidden_beyond_cut');
    if (outdated.listedBeyondCut) issues.push('listed_beyond_cut');
    if (!payload.coveredIdsComplete) issues.push('ids_incomplete');
    if (!opening) issues.push('balances_unreadable');
  }
  const listed = new Set(payload?.coveredIds);
  const counted = winners.filter(
    (w) => memberOpens(w, admission.historyFrom) && !listed.has(w.recordId),
  );
  const balanceConfirmed = issues.length === 0;
  return {
    balances: balanceOf({ snapshot: opening ?? [], transactions: transactionsOf(counted) }),
    config: applyConfig(payload?.config, counted),
    balanceConfirmed,
    configConfirmed: balanceConfirmed && payload?.configStale === false,
    issues,
  };
}

export type SnapshotInput = {
  schemaVersion: number;
  maxRecordSize: number; // limits.max_record_size
  balances: Money[];
  config: SnapshotConfig;
  cut: Record<string, number>;
  coveredIds: string[];
};

async function writeSnapshot(
  writer: W.Writer,
  view: W.KeyringView,
  admission: Admission,
  at: { recordId: string; version: number },
  input: SnapshotInput,
  previous?: OpeningSnapshotPayload,
): Promise<W.Built> {
  const { userId, serverName, historyFrom, admissionHash } = admission;
  const balances = perCurrency(input.balances);
  if (balances.length > CAPS.balances) fail('too_large');
  for (const b of input.config.budgets) {
    currency(b.currency);
    if (safe(b.amount) < 0) fail('bad_amount');
  }
  const full = [...view.state.members.values()].filter((m) => m.historyFrom === undefined);
  const recipients = [trusted(view, admission), ...full.flatMap((m) => known(view, m) ?? [])];
  const plain = pad(text(JSON.stringify(balances)));
  const sealedBalances = recipients.map((r) => {
    const info = balanceInfo({ spaceId: view.spaceId, ...at }, r);
    const sealed = sealBase(r.uekPub, info, EMPTY, plain);
    const [enc, ct] = [sealed.enc, sealed.ciphertext].map(base64url) as [string, string];
    return { userId: r.userId, serverName: r.serverName, enc, ct };
  });

  const payloadWith = (
    config: SnapshotConfig,
    configStale: boolean,
    coveredIdsComplete: boolean,
  ): OpeningSnapshotPayload => ({
    ...{ kind: 'opening_snapshot', userId, serverName, historyFrom, admissionHash },
    ...{ balanceSealVersion: SEAL_VERSION, sealedBalances, config, configStale, cut: input.cut },
    ...{ coveredIds: coveredIdsComplete ? input.coveredIds : [], coveredIdsComplete },
  });
  const devSeq = view.counters.devSeq + 1;
  const fits = (p: OpeningSnapshotPayload) => {
    const inner = innerOf(writer, view, devSeq, p, false);
    const size = pad(text(JSON.stringify(inner))).length + TAG_LENGTH;
    const { categories, budgets } = p.config;
    const capped = categories.length <= CAPS.categories && budgets.length <= CAPS.budgets;
    return capped && size <= input.maxRecordSize;
  };
  // A stale config only unconfirms the config, so it is tried before dropping the listed ids.
  const candidates = [true, false].flatMap((complete) => [
    payloadWith(input.config, false, complete),
    ...(previous ? [payloadWith(previous.config, true, complete)] : []),
  ]);
  const usable = previous ? candidates : candidates.slice(0, 1);
  const payload = usable.find(fits) ?? fail('too_large');
  const planned = { ...at, schemaVersion: input.schemaVersion, payload, key: view.ek };
  return writeChain(writer, view, [planned]);
}

// Version 1, by the inviting device right after its admitting transition (view.parent).
export async function buildOpeningSnapshot(
  writer: W.Writer,
  view: W.KeyringView,
  member: UserRef,
  input: SnapshotInput & { own?: Pick<WalletView, 'balanceConfirmed' | 'configConfirmed'> },
): Promise<W.Built> {
  requireAdmin(view.state, writer.user);
  const { epoch } = view.state;
  if (memberOf(view.state, member)?.historyFrom !== epoch) fail('not_from_join');
  if (view.parent.epoch !== epoch || view.parent.authorDeviceId !== writer.deviceId)
    fail('not_inviter');
  const fromJoin = memberOf(view.state, writer.user)?.historyFrom !== undefined;
  if (fromJoin && !(input.own?.balanceConfirmed && input.own.configConfirmed))
    fail('unconfirmed_view');
  const admissionHash = R.keyringHeadOf(view.parent).hash;
  const fromJoinMembers = [...view.state.members.values()].filter((m) => m.historyFrom === epoch);
  const position = fromJoinPosition(fromJoinMembers, member);
  if (position === 0) fail('not_from_join');
  if (view.counters.devSeq + 1 !== view.parent.devSeq + position) fail('not_inviter');
  const admission = {
    ...member,
    historyFrom: epoch,
    admissionHash,
    authorDeviceId: view.parent.authorDeviceId,
    devSeq: view.parent.devSeq,
    position,
  };
  return writeSnapshot(writer, view, admission, { recordId: uuidv7(), version: 1 }, input);
}

// A later version of the live record; the caller has pulled first and waited a random delay.
export async function buildSnapshotUpdate(
  writer: W.Writer,
  view: W.KeyringView,
  winner: Pick<LiveSnapshot, 'recordId' | 'version' | 'payload'>,
  admission: VerifiedAdmission,
  input: SnapshotInput & { warnings: readonly string[]; pendingPushes: number },
): Promise<W.Built> {
  requireAdmin(view.state, writer.user);
  const { recordId, version, payload } = winner;
  if (
    K.memberKey(payload) !== K.memberKey(admission) ||
    payload.historyFrom !== admission.historyFrom ||
    payload.admissionHash !== admission.admissionHash
  )
    fail('not_from_join');
  if (memberOf(view.state, payload)?.historyFrom !== payload.historyFrom) fail('not_from_join');
  const inviterAdmin = memberOf(view.state, admission.inviter)?.role === 'admin';
  if (
    !fullAdmin(view.state, writer.user) &&
    !(inviterAdmin && K.memberKey(writer.user) === K.memberKey(admission.inviter))
  )
    fail('from_join_admin');
  if (input.pendingPushes !== 0 || input.warnings.some((w) => w === 'W5' || w === 'W23'))
    fail('blocked_sync');
  if (Object.entries(payload.cut).some(([d, n]) => (input.cut[d] ?? 0) < n)) fail('cut_regression');
  const next = { recordId, version: version + 1 };
  return writeSnapshot(writer, view, payload, next, input, payload);
}

const shareInfo = (spaceId: string, recordId: string, { userId, serverName }: UserRef) =>
  lp(label('moneta:key-share:v2'), text(spaceId), text(recordId), text(userId), text(serverName));

export function encodeShare(keys: ReadonlyMap<number, K.Bundle>): Uint8Array {
  const items = [...keys].sort(([a], [b]) => a - b);
  return list(items.map(([epoch, bundle]) => lp(uint(epoch), K.encodeBundle(bundle))));
}

const ITEM = 4 + 4 + 8 + 4 + 65;
// Canonical only: re-encoding must give the same bytes (ascending, distinct epochs; exact lengths).
export function decodeShare(bytes: Uint8Array): Map<number, K.Bundle> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = (bytes.length - 4) / ITEM;
  if (!Number.isInteger(n) || n < 1) fail('bad_share');
  const out = new Map<number, K.Bundle>();
  for (let at = 4; at < bytes.length; at += ITEM) {
    const epoch = view.getBigUint64(at + 8);
    if (epoch > BigInt(Number.MAX_SAFE_INTEGER)) fail('bad_share');
    out.set(Number(epoch), K.decodeBundle(bytes.slice(at + 20, at + ITEM)));
  }
  const again = encodeShare(out);
  if (again.length !== bytes.length || again.some((b, i) => b !== bytes[i])) fail('bad_share');
  return out;
}

function known(view: W.KeyringView, target: UserRef): K.BundleRecipient | undefined {
  const r = view.recipients.find((x) => K.memberKey(x) === K.memberKey(target));
  const binding = r && { userId: r.userId, serverName: r.serverName, uekPub: r.uekPub };
  const pinned = r?.trust === 'pinned' || r?.trust === 'verified';
  const signed = r && binding && verifyObject(uekBindingCodec, binding, r.uekBindingSig, r.umkPub);
  return r && pinned && signed && signed.ok ? r : undefined;
}
const trusted = (view: W.KeyringView, target: UserRef) =>
  known(view, target) ?? fail('untrusted_recipient');

// spaces.md D18 upgrade: every past EK and HK to a from-join member, then a rotation covering it.
export async function buildUpgrade(
  writer: W.Writer,
  view: W.KeyringView,
  target: UserRef,
  keys: ReadonlyMap<number, K.Bundle>,
): Promise<{ share: W.Built; transition: W.BuiltTransition }> {
  requireAdmin(view.state, writer.user);
  if (memberOf(view.state, target)?.historyFrom === undefined) fail('not_from_join');
  const epochs = Array.from({ length: view.state.epoch + 1 }, (_, e) => keys.get(e));
  const sameEk = keys.get(view.state.epoch)?.ek.every((b, i) => b === view.ek[i]) ?? false;
  if (keys.size !== epochs.length || !sameEk || epochs.some((b) => b?.hk === undefined))
    fail('incomplete_keys');
  const recipient = trusted(view, target);

  const recordId = uuidv7();
  const info = shareInfo(view.spaceId, recordId, target);
  const sealed = sealKey(recipient.uekPub, info, encodeShare(keys));
  const [enc, ct] = [sealed.enc, sealed.ciphertext].map(base64url) as [string, string];
  const { userId, serverName } = target;
  const payload: K.KeySharePayload = { kind: 'key_share', userId, serverName, enc, ct };
  const planned = { ...fresh(W.KEYRING_SCHEMA_VERSION, payload, view.ek), recordId };
  const share = await writeChain(writer, view, [planned]);
  const { user: author, deviceId: authorDeviceId } = writer;
  const mine = { author, authorDeviceId, devSeq: share.counters.devSeq, payload };
  const prior = view.covered ?? { roleChanges: [], keyShares: [] };
  const covered = { ...prior, keyShares: [...prior.keyShares, mine] };
  const rotation = { ...view, counters: share.counters, covered };
  return { share, transition: await W.buildTransition(writer, rotation, {}) };
}

export type ShareRecord = { spaceId: string; recordId: string; payload: K.KeySharePayload };
export function openKeyShare(uekSecret: Uint8Array, self: UserRef, r: ShareRecord) {
  const { spaceId, recordId, payload } = r;
  const enc = fromBase64url(payload.enc);
  const ct = fromBase64url(payload.ct);
  if (K.memberKey(payload) !== K.memberKey(self) || !enc || !ct) return fail('bad_share');
  return decodeShare(openKey(uekSecret, shareInfo(spaceId, recordId, self), enc, ct));
}
