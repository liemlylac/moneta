import { editKeyClass } from './history.js';
import type { UserRef } from './identity.js';
import type { DevSeqMap } from './integrity.js';
import * as K from './keyring.js';
import type { JoinResult } from './keyring-joiner.js';
import { recordHashOf } from './keyring-replay.js';
import type { AppliedEpoch, Held, HeldRow, ReplayResult, Verdict } from './keyring-replay.js';
import * as R from './records.js';

export type WriteBlockCode = 'W5b' | 'W16' | 'W19' | 'W20' | 'W21' | 'stale_epoch';
export type WriteBlock = {
  code: WriteBlockCode;
  deviceIds: string[];
  recordIds: string[];
  role?: K.Role; // W19: the skipped transition's author's verified role at `e`
};
export type WriteBadge = { code: 'W5b' | 'W20'; deviceIds: string[]; recordIds: string[] };

// `entries` and `knownKeys` are what replay / admitJoiner got; `keyring` is what it returned.
export type WriteInput = {
  spaceId: string;
  entries: readonly Held[];
  knownKeys?: ReadonlyMap<number, K.Bundle>;
  keyring: ReplayResult | JoinResult;
  isRevoked: (deviceId: string) => boolean;
  epoch: number;
  removingUsers?: readonly UserRef[]; // the write is a room admin's transition removing these
  heldW12?: boolean; // an own push in this space is refused and held
  floors?: DevSeqMap; // as given to replay / admitJoiner
};

export type RewriteRecord = {
  epoch: number;
  originEpoch: number | undefined;
  kind: string;
  keyring: boolean;
  losing?: K.EpochPayload;
};
export type RewriteTarget =
  | { kind: 'withdraw' }
  | { kind: 'wait'; code: 'W18' }
  | { kind: 'rewrite'; epoch: number; keyClass: 'ek' | 'hk' };
export type RedoHistory = {
  appliedEpoch: number;
  redoneAt: readonly number[];
  afterEpoch?: number;
};

type Entry = { link: R.ChainLink; author: UserRef; row?: HeldRow };
type Opened = Entry & { inner: R.RecordInner; epoch?: K.EpochPayload };
type Er = Opened & { epoch: K.EpochPayload };

const headKey = (h: R.KeyringHead) => `${h.recordId}:${String(h.version)}:${h.hash}`;
const lost = (v?: Verdict) => v?.state === 'skipped' || v?.state === 'superseded';
const keyList = (b?: K.Bundle) => (b === undefined ? [] : b.hk ? [b.ek, b.hk] : [b.ek]);
const named = (...causes: Entry[]) => ({
  deviceIds: [...new Set(causes.map((c) => c.link.authorDeviceId))],
  recordIds: causes.map((c) => c.link.recordId),
});

function read(row: HeldRow, keys: Uint8Array[]): R.RecordInner | undefined {
  if (keys.length === 0) return undefined;
  try {
    const r = R.verifyRecord(row.record, { ...row.ctx, canWrite: () => true, keys });
    return r.status === 'verified' ? r.inner : undefined;
  } catch (e) {
    if (e instanceof R.RecordError && ['bad_ciphertext', 'bad_payload'].includes(e.code)) return;
    throw e;
  }
}

function epochPayload(inner: R.RecordInner): K.EpochPayload | undefined {
  try {
    const p = K.parseKeyringPayload(inner.payload, 'k_pub');
    return p.kind === 'epoch' ? p : undefined;
  } catch (e) {
    if (e instanceof R.RecordError) return undefined;
    throw e;
  }
}

// crypto-spec § Integrity rule 5 and § Concurrent transitions (W19, W20).
function evaluate(input: WriteInput): { blocks: WriteBlock[]; badges: WriteBadge[] } {
  const { chain, verdicts, warnings } = input.keyring;
  const tip = chain.at(-1);
  const floors = input.floors ?? {};
  const badFloor = !Object.values(floors).every((n) => Number.isSafeInteger(n) && n >= 1);
  if (badFloor || !tip || !Number.isSafeInteger(input.epoch) || input.epoch > tip.state.epoch)
    throw new K.KeyringError('precondition');
  const applied = tip.state.epoch;
  const memberOf = (u: UserRef) => tip.state.members.get(K.memberKey(u));
  const blocks: WriteBlock[] = [];
  const badges: WriteBadge[] = [];
  if (input.epoch < applied) blocks.push({ code: 'stale_epoch', deviceIds: [], recordIds: [] });

  const entries = input.entries.map((h): Entry => {
    if ('stub' in h) return { link: h.stub, author: h.author };
    const { userId, serverName } = h.ctx.author;
    return { link: R.chainLinkOf(h.record), author: { userId, serverName }, row: h };
  });
  const byDev = new Map<string, Map<number, Entry>>();
  for (const e of entries) {
    const dev = byDev.get(e.link.authorDeviceId) ?? new Map<number, Entry>();
    byDev.set(e.link.authorDeviceId, dev);
    if (!dev.has(e.link.devSeq) || e.row) dev.set(e.link.devSeq, e);
  }
  const keysAt = (epoch: number) => [
    ...keyList(chain.find((c) => c.state.epoch === epoch)?.bundle),
    ...keyList(input.knownKeys?.get(epoch)),
  ];
  const kPub = K.kPub(input.spaceId);
  const opened = entries.flatMap((e): Opened[] => {
    if (!e.row) return [];
    const pub = read(e.row, [kPub]);
    if (pub) {
      const epoch = epochPayload(pub);
      return epoch ? [{ ...e, inner: pub, epoch }] : [];
    }
    const inner = read(e.row, keysAt(e.link.epoch));
    return inner ? [{ ...e, inner }] : [];
  });
  const ers = opened.filter((o): o is Er => o.epoch !== undefined);
  const byHead = new Map(ers.map((er) => [headKey(R.keyringHeadOf(er.link)), er]));
  const verdict = (e: Entry) => verdicts.get(recordHashOf(e.link));
  const removing = new Set((input.removingUsers ?? []).map(K.memberKey));
  const isAdmin = (u: UserRef) => memberOf(u)?.role === 'admin';

  // A carve-out cause blocks in every case; any other clears to a badge once its user is not a
  // member, and never blocks a removal of that user (Open question 1, B narrowed to W20).
  const w5b = (cause: Entry, carveOut: boolean) => {
    const block = { code: 'W5b' as const, ...named(cause) };
    if (carveOut) blocks.push(block);
    else if (!memberOf(cause.author)) badges.push(block);
    else if (!removing.has(K.memberKey(cause.author))) blocks.push(block);
  };

  const w20 = (cause: Entry, e: Er) => {
    const sealed = new Set(e.epoch.sealed.map(K.memberKey));
    const drops = [...tip.state.members.keys()].some((m) => !sealed.has(m));
    const { authorDeviceId, devSeq } = e.link;
    const redone = chain.some(
      (c) => c.record.authorDeviceId === authorDeviceId && c.record.devSeq > devSeq,
    );
    const cleared = redone || input.isRevoked(authorDeviceId) || !isAdmin(e.author);
    const exempt = removing.has(K.memberKey(e.author)); // a removal of E's author
    if (drops && !cleared && exempt) return;
    (drops && !cleared ? blocks : badges).push({ code: 'W20', ...named(cause, e) });
  };

  // A keyringHead names an `epoch` record; one the client does not hold opened is lacking
  // (a withdrawn one is held only as a stub).
  for (const o of opened) {
    const head = o.inner.keyringHead;
    const target = head ? byHead.get(headKey(head)) : undefined;
    const tv = target && verdict(target);
    if (head && (!target || tv?.state === 'pending')) w5b(o, false);
    else if (target && lost(tv) && !o.epoch) w20(o, target);
  }

  const appliedHead = headKey(R.keyringHeadOf(tip.record));
  const candidate = (er: Er) =>
    er.link.epoch === applied + 1 &&
    er.inner.keyringHead !== null &&
    headKey(er.inner.keyringHead) === appliedHead;
  for (const er of ers) if (candidate(er) && verdict(er)?.state === 'pending') w5b(er, true);

  // A stub, or a row this client cannot open, above the applied epoch may hide a transition.
  const sameRecord = (a: R.ChainLink, b: R.ChainLink) =>
    a.recordId === b.recordId && a.authorDeviceId === b.authorDeviceId;
  for (const e of entries) {
    if (e.link.epoch <= applied || ers.some((er) => er.link === e.link)) continue;
    if (e.row && verdict(e)?.state !== 'pending') continue;
    const later = entries.some(
      (x) =>
        sameRecord(x.link, e.link) &&
        (x.link.version > e.link.version || (!e.row && x.row && x.link.version === e.link.version)),
    );
    if (!later) w5b(e, isAdmin(e.author));
  }

  for (const w of warnings)
    if (w.code === 'W16' || w.code === 'W21')
      blocks.push({ code: w.code, deviceIds: w.deviceIds, recordIds: w.recordIds });

  // W19: the cause is a complete transition, held as rows, that the client skipped as invalid.
  const held = (d: string, n: number) => {
    for (let s = (floors[d] ?? 0) + 1; s <= n; s++) if (!byDev.get(d)?.has(s)) return false;
    return true;
  };
  const complete = (er: Er) => {
    const { authorDeviceId: d, devSeq, epoch } = er.link;
    if (!held(d, devSeq - 1) || !Object.entries(er.inner.seen).every(([x, n]) => held(x, n)))
      return false;
    for (let s = devSeq - 1; s >= 1; s--) {
      const e = byDev.get(d)?.get(s);
      if (!e || e.link.epoch !== epoch || ers.some((c) => c.link === e.link)) break;
      if (!e.row) return false;
    }
    return true;
  };
  const invalid = (er: Er) => {
    const v = verdict(er);
    return v?.state === 'skipped' && v.reason !== 'author_not_admin' && complete(er);
  };
  const w16Ids = new Set(warnings.filter((w) => w.code === 'W16').flatMap((w) => w.recordIds));
  const frozen = ers.filter(
    (er) =>
      invalid(er) && (w16Ids.has(er.link.recordId) || (input.heldW12 === true && candidate(er))),
  );
  for (const er of frozen) {
    const parent = er.inner.keyringHead && headKey(er.inner.keyringHead);
    const atE = chain.find((c) => headKey(R.keyringHeadOf(c.record)) === parent);
    const role = atE?.state.members.get(K.memberKey(er.author))?.role;
    blocks.push({ code: 'W19', ...named(er), ...(role ? { role } : {}) });
  }
  return { blocks, badges };
}

export const writeBlocks = (input: WriteInput): WriteBlock[] => evaluate(input).blocks;
export const writeBadges = (input: WriteInput): WriteBadge[] => evaluate(input).badges;

const EK_ONLY = new Set(['opening_snapshot', 'linked_chat', 'checkpoint']);

// crypto-spec § Concurrent transitions, re-write bullet; D18 for the key class.
export function rewriteTarget(
  record: RewriteRecord,
  applied: readonly AppliedEpoch[],
): RewriteTarget {
  if (record.keyring) return { kind: 'withdraw' };
  const tip = applied.at(-1);
  if (!tip) throw new K.KeyringError('precondition');
  const removed = new Set<string>();
  const { losing } = record;
  if (losing) {
    const atE = applied.find((c) => c.state.epoch === losing.epoch - 1);
    if (!atE) throw new K.KeyringError('precondition');
    const kept = new Set(losing.sealed.map(K.memberKey));
    for (const m of atE.state.members.keys()) if (!kept.has(m)) removed.add(m);
  }
  const members = [...tip.state.members];
  if (members.some(([m]) => removed.has(m))) return { kind: 'wait', code: 'W18' };
  const keyClass = EK_ONLY.has(record.kind)
    ? 'ek'
    : editKeyClass(tip.state, record.originEpoch, true);
  if (keyClass === 'hk' && !tip.bundle?.hk) return { kind: 'wait', code: 'W18' };
  return { kind: 'rewrite', epoch: tip.state.epoch, keyClass };
}

// Once after a refusal, then at most once per newly applied epoch; otherwise W12 holds.
export function redoAllowed({ appliedEpoch, redoneAt, afterEpoch }: RedoHistory): boolean {
  const valid = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (
    !valid(appliedEpoch) ||
    !redoneAt.every(valid) ||
    (afterEpoch !== undefined && !valid(afterEpoch))
  )
    throw new K.KeyringError('precondition');
  return (
    (afterEpoch === undefined || appliedEpoch > afterEpoch) &&
    redoneAt.every((e) => e < appliedEpoch)
  );
}
