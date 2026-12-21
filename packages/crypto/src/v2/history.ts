import { v7 as uuidv7 } from 'uuid';
import { base64url, fromBase64url } from './dpop.js';
import { list, lp, text, uint } from './encoding.js';
import { openKey, sealKey } from './hpke.js';
import { uekBindingCodec, verifyObject, type UserRef } from './identity.js';
import { label } from './kdf.js';
import * as K from './keyring.js';
import * as W from './keyring-writer.js';
import * as R from './records.js';

type RefusedWrite = 'not_admin' | 'not_from_join' | 'incomplete_keys' | 'untrusted_recipient';
export type HistoryErrorCode = RefusedWrite | 'no_hk' | 'bad_share' | 'bad_amount';

export class HistoryError extends Error {
  override readonly name = 'HistoryError';
  constructor(readonly code: HistoryErrorCode) {
    super(`history: ${code}`);
  }
}

export type Money = { currency: string; amount: number };
type Snapshot = { balances: Money[]; config: unknown };
export type OpeningSnapshotPayload = Snapshot & { kind: 'opening_snapshot' };
type Adjustment = { currency: string; delta: number; at: number };
export type AdjustmentPayload = Adjustment & { kind: 'balance_adjustment' };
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
export function editKeyClass(state: K.KeyringState, originEpoch: number, superseded = false) {
  const preJoin = (from: number) => originEpoch < from || (superseded && originEpoch === from);
  const joins = [...state.members.values()].flatMap((m) => m.historyFrom ?? []);
  return joins.some(preJoin) ? 'hk' : 'ek';
}

type Planned = { recordId: string; version: number; schemaVersion: number; payload: unknown };
type Keyed = Planned & { key: Uint8Array; deleted?: boolean };
const fresh = (schemaVersion: number, payload: unknown, key: Uint8Array): Keyed => ({
  ...{ recordId: uuidv7(), version: 1, schemaVersion, payload, key },
});

async function writeChain(writer: W.Writer, view: HistoryView, planned: Keyed[]): Promise<W.Built> {
  let counters = view.counters;
  const records: R.RecordEnvelope[] = [];
  const keyringHead = R.keyringHeadOf(view.parent);
  for (const { payload, key, deleted = false, ...id } of planned) {
    const devSeq = counters.devSeq + 1;
    const own = devSeq > 1 ? { [writer.deviceId]: devSeq - 1 } : {};
    const inner = { payload, deleted, seen: { ...view.seen, ...own }, keyringHead };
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

// One formula for both views: full history passes every transaction and nothing else; a from-join
// member passes its opening snapshot, its post-join transactions and its adjustments.
export function balanceOf(parts: {
  snapshot?: readonly Money[];
  transactions: readonly Money[];
  adjustments?: readonly AdjustmentPayload[];
}): Map<string, bigint> {
  const adjustments = (parts.adjustments ?? []).map((a) => ({ ...a, amount: a.delta }));
  return totals([...(parts.snapshot ?? []), ...parts.transactions, ...adjustments]);
}

export function adjustmentsFor(before: readonly Money[], after: readonly Money[], at: number) {
  const [old, now] = [totals(before), totals(after)];
  const currencies = [...new Set([...old.keys(), ...now.keys()])].sort();
  return currencies.flatMap((c): AdjustmentPayload[] => {
    const delta = (now.get(c) ?? 0n) - (old.get(c) ?? 0n);
    if (delta === 0n) return [];
    return [{ kind: 'balance_adjustment', currency: c, delta: safe(Number(delta)), at: safe(at) }];
  });
}

type Change = { originEpoch: number; deleted: boolean; before: Money[]; after: Money[] };
export type Edit = Planned & Change & { at: number };

// A pre-join version goes under HK and its balance effect under EK; never falls back to EK.
export async function buildEdit(writer: W.Writer, view: HistoryView, edit: Edit): Promise<W.Built> {
  const { originEpoch, deleted, before, after, at, ...version } = edit;
  if (editKeyClass(view.state, originEpoch) === 'ek')
    return writeChain(writer, view, [{ ...version, key: view.ek, deleted }]);
  const hk = view.hk ?? fail('no_hk');
  const adjustments = adjustmentsFor(before, deleted ? [] : after, at);
  const effects = adjustments.map((p) => fresh(version.schemaVersion, p, view.ek));
  return writeChain(writer, view, [{ ...version, key: hk, deleted }, ...effects]);
}

const perCurrency = (items: readonly Money[]): Money[] =>
  totals(items).size === items.length
    ? items.map(({ currency: c, amount }) => ({ currency: c, amount }))
    : fail('bad_amount');

export async function buildOpeningSnapshot(
  writer: W.Writer,
  view: HistoryView,
  { schemaVersion, balances, config }: Snapshot & { schemaVersion: number },
): Promise<W.Built> {
  requireAdmin(view.state, writer.user);
  if (![...view.state.members.values()].some((m) => m.historyFrom === view.state.epoch))
    fail('not_from_join');
  const payload = { kind: 'opening_snapshot', balances: perCurrency(balances), config };
  return writeChain(writer, view, [fresh(schemaVersion, payload, view.ek)]);
}

// The joiner trusts a snapshot only from an admin, at its own admitting epoch (spaces.md D18).
export type SnapshotRecord = { author: UserRef; epoch: number; payload: OpeningSnapshotPayload };
export function acceptOpeningSnapshot(state: K.KeyringState, self: UserRef, r: SnapshotRecord) {
  const { author, epoch, payload } = r;
  requireAdmin(state, author);
  if (memberOf(state, self)?.historyFrom !== epoch) fail('not_from_join');
  return perCurrency(payload.balances);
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

function trusted(view: W.KeyringView, target: UserRef): K.BundleRecipient {
  const r = view.recipients.find((x) => K.memberKey(x) === K.memberKey(target));
  const binding = r && { userId: r.userId, serverName: r.serverName, uekPub: r.uekPub };
  const known = r?.trust === 'pinned' || r?.trust === 'verified';
  const signed = r && binding && verifyObject(uekBindingCodec, binding, r.uekBindingSig, r.umkPub);
  return r && known && signed && signed.ok ? r : fail('untrusted_recipient');
}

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
