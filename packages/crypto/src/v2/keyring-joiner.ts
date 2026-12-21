import { HpkeError } from './hpke.js';
import type { UserRef } from './identity.js';
import { stubsOnTop, type StubRef } from './integrity.js';
import * as K from './keyring.js';
import { replayFrom } from './keyring-replay.js';
import type { HeldRow, ReplayInput, ReplayResult, ReplayStart } from './keyring-replay.js';
import type { RecordState, ReplayWarning, Verdict, WarningCode } from './keyring-replay.js';
import * as R from './records.js';

export type JoinWarning = Omit<ReplayWarning, 'code'> & { code: WarningCode | 'W17' | 'W21' };
export type JoinResult = Omit<ReplayResult, 'warnings'> & { warnings: JoinWarning[] };
export type MemberListCheck = { ignored: false } | { ignored: true; warning: JoinWarning };

type Row = HeldRow & { link: R.ChainLink; author: UserRef };
type Entry = { seq: number; link: R.ChainLink; author: UserRef; row?: Row };
type Er = { row: Row; inner: R.RecordInner; payload: K.EpochPayload; head: string; parent: string };
type Outcome =
  | { kind: 'pending' | 'skipped'; reason: string }
  | { kind: 'superseded'; rival: Er }
  | { kind: 'valid'; start: ReplayStart };

const headKey = (h: R.KeyringHead) => `${h.recordId}:${String(h.version)}:${h.hash}`;
const idOf = (l: R.ChainLink) => `${l.recordId}/${String(l.version)}`;
const roleIn = (list: readonly K.SealedEntry[], u: UserRef) =>
  list.find((m) => K.memberKey(m) === K.memberKey(u))?.role;
type Listed = UserRef & { role: K.Role; historyFrom?: number };
const sameSet = (want: ReadonlyMap<string, K.Member>, got: readonly Listed[], history: boolean) =>
  got.length === want.size &&
  got.every((g) => {
    const m = want.get(K.memberKey(g));
    return m?.role === g.role && (!history || m.historyFrom === g.historyFrom);
  });

function read(row: HeldRow, key: Uint8Array, keyClass: K.KeyClass) {
  try {
    const r = R.verifyRecord(row.record, { ...row.ctx, canWrite: () => true, keys: [key] });
    if (r.status !== 'verified') return undefined;
    return { inner: r.inner, payload: K.parseKeyringPayload(r.inner.payload, keyClass) };
  } catch (e) {
    if (e instanceof R.RecordError && ['bad_ciphertext', 'bad_payload'].includes(e.code)) return;
    throw e;
  }
}

// crypto-spec § Epoch transitions, from-join joiner bullet; W17 for a member that replayed `e`.
export function checkMemberList(replayed: K.KeyringState, t: K.GenesisTransition): MemberListCheck {
  const { header } = t.epochRecord;
  if (replayed.epoch !== header.epoch) throw new K.KeyringError('precondition');
  const list = t.records.map((r) => r.payload).find((p) => p.kind === 'member_list');
  if (list === undefined || sameSet(replayed.members, list.members, true))
    return { ignored: false };
  const ids = { deviceIds: [header.authorDeviceId], recordIds: [header.recordId] };
  return { ignored: true, warning: { code: 'W17', ...ids } };
}

export function admitJoiner(input: ReplayInput): JoinResult {
  const { spaceId, self, uekSecret, fullResync } = input;
  const entries = input.entries.map((h): Entry => {
    if ('stub' in h) return { seq: h.seq, link: h.stub, author: h.author };
    const row = { ...h, link: R.chainLinkOf(h.record), author: h.ctx.author };
    return { ...row, row };
  });
  const byDev = new Map<string, Map<number, Entry>>();
  for (const e of entries) {
    const dev = byDev.get(e.link.authorDeviceId) ?? new Map<number, Entry>();
    byDev.set(e.link.authorDeviceId, dev);
    if (!dev.has(e.link.devSeq) || e.row) dev.set(e.link.devSeq, e);
  }
  const kPub = K.kPub(spaceId);
  const ers: Er[] = [];
  for (const { row } of [...entries].sort((a, b) => a.seq - b.seq)) {
    const o = row && read(row, kPub, 'k_pub');
    if (!row || o?.payload.kind !== 'epoch') continue;
    const { inner, payload } = o;
    const parent = inner.keyringHead ? headKey(inner.keyringHead) : '';
    ers.push({ row, inner, payload, head: headKey(R.keyringHeadOf(row.link)), parent });
  }
  const byHead = new Map(ers.map((er) => [er.head, er]));
  const mine = (er: Er) => er.payload.sealed.find((s) => K.memberKey(s) === K.memberKey(self));
  const onTop = stubsOnTop(entries.map((e) => ({ link: e.link, stub: !e.row })));
  const held = (d: string, n: number) =>
    Array.from({ length: n }, (_, i) => byDev.get(d)?.has(i + 1)).every(Boolean);

  // The device's run of consecutive dev_seq at the epoch record's epoch just below it.
  const batchOf = (er: Er) => {
    const { authorDeviceId, devSeq, epoch } = er.row.link;
    const run: Entry[] = [];
    for (let s = devSeq - 1; s >= 1; s--) {
      const e = byDev.get(authorDeviceId)?.get(s);
      if (!e || e.link.epoch !== epoch || ers.some((er) => er.row === e.row)) break;
      run.unshift(e);
    }
    return { rows: run.flatMap((e) => (e.row ? [e.row] : [])), stubs: run.filter((e) => !e.row) };
  };

  const judge = (a: Er): Outcome => {
    const parent = byHead.get(a.parent);
    if (!parent) return { kind: 'pending', reason: 'incomplete' };
    const x = a.row.link.epoch;
    const admin = (u: UserRef) => roleIn(parent.payload.sealed, u) === 'admin';
    const lower = (c: Er) => c.row.seq < a.row.seq && c.row.link.epoch === x;
    const rival = ers.find((c) => lower(c) && c.parent === a.parent && admin(c.row.author));
    if (rival) return { kind: 'superseded', rival };
    const skip = (reason: string) => ({ kind: 'skipped', reason }) as const;
    if (!admin(a.row.author)) return skip('author_not_admin');
    const { rows, stubs } = batchOf(a);
    const seen = a.inner.seen;
    const covers = (s: StubRef) => s.devSeq <= (seen[s.authorDeviceId] ?? 0);
    const adminStub = onTop.some((s) => {
      const e = byDev.get(s.authorDeviceId)?.get(s.devSeq);
      return e?.link.epoch === parent.row.link.epoch && covers(s) && admin(e.author);
    });
    const { authorDeviceId: dev, devSeq } = a.row.link;
    const seenHeld = Object.entries(seen).every(([d, n]) => held(d, n));
    if (stubs.length > 0 || adminStub || !held(dev, devSeq - 1) || !seenHeld)
      return { kind: 'pending', reason: 'incomplete' };
    let bundle: K.Bundle;
    try {
      bundle = K.openBundle(uekSecret, spaceId, x, self, mine(a) as K.SealedEntry);
    } catch (e) {
      if (e instanceof HpkeError || e instanceof K.KeyringError)
        return { kind: 'pending', reason: 'no_key' };
      throw e;
    }
    const shape = a.row.link.version === 1 && !a.inner.deleted && a.payload.epoch === x;
    if (!shape || x !== parent.row.link.epoch + 1) return skip('epoch_mismatch');
    const lists: K.MemberListPayload[] = [];
    for (const row of rows) {
      const o = read(row, bundle.ek, 'ek');
      if (!o || o.inner.deleted || row.link.version !== 1) return skip('not_in_transition');
      if (o.payload.kind === 'member_list') lists.push(o.payload);
      else if (o.payload.kind !== 'membership') return skip('bad_payload');
    }
    const [list, ...extra] = lists;
    if (list === undefined || extra.length > 0) return skip('member_list_mismatch');
    const members = new Map(list.members.map((m) => [K.memberKey(m), m]));
    if (members.get(K.memberKey(a.row.author))?.role !== 'admin') return skip('author_not_admin');
    if (!sameSet(members, a.payload.sealed, false)) return skip('sealed_mismatch');
    const state = { epoch: x, members };
    const start = { record: a.row.link, payload: a.payload, state, bundle };
    return { kind: 'valid', start: { applied: start, keys: new Map([[x, bundle]]) } };
  };

  const verdicts = new Map<Row, Verdict>();
  const warnings: JoinWarning[] = [];
  const warn = (code: JoinWarning['code'], list: Er[]) => {
    const deviceIds = [...new Set(list.map((er) => er.row.link.authorDeviceId))];
    warnings.push({ code, deviceIds, recordIds: list.map((er) => er.row.link.recordId) });
  };
  const settle = (er: Er, state: RecordState, reason?: string) => {
    verdicts.set(er.row, reason === undefined ? { state } : { state, reason });
    for (const row of batchOf(er).rows)
      verdicts.set(row, { state: state === 'pending' ? state : 'superseded' });
  };

  const candidates = ers
    .filter((er) => er.parent !== '' && mine(er))
    .sort((a, b) => a.row.link.epoch - b.row.link.epoch);
  const lost: [Er, Er][] = [];
  let admitted: { win: Er; start: ReplayStart } | undefined;
  for (const a of candidates) {
    const o = judge(a);
    admitted = o.kind === 'valid' ? { win: a, start: o.start } : undefined;
    if (o.kind === 'valid') break;
    settle(a, o.kind, o.kind === 'superseded' ? 'lower_seq_rival' : o.reason);
    if (o.kind === 'superseded') lost.push([a, o.rival]);
    if (o.kind === 'skipped') warn('W10', [a]);
    if (o.kind !== 'pending') continue;
    if (o.reason === 'incomplete' && fullResync) warn('W5', [a]);
    break;
  }

  const { win, start } = admitted ?? {};
  for (const c of win ? ers : []) {
    if (c === win || c.row.link.epoch !== win?.row.link.epoch || verdicts.has(c.row)) continue;
    settle(c, 'superseded', c.parent === win.parent ? undefined : 'other_parent');
    if (c.parent !== win.parent) warn('W16', [c, win]);
  }
  for (const a of win ? [] : candidates) if (!verdicts.has(a.row)) settle(a, 'pending', 'awaiting');
  const waiting = candidates.some((a) => verdicts.get(a.row)?.state === 'pending');
  if (!win && fullResync && !waiting) for (const pair of lost) warn('W21', pair);
  const none = { chain: [], records: new Map<string, Verdict>(), skippedRoleChanges: [] };
  const res = start ? replayFrom(start, input) : { ...none, warnings: [] };
  for (const [row, v] of verdicts) res.records.set(idOf(row.link), v);
  return { ...res, warnings: [...warnings, ...res.warnings] };
}
