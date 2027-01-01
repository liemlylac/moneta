import { HpkeError } from './hpke.js';
import type { UserRef } from './identity.js';
import { stubsOnTop, type DevSeqMap } from './integrity.js';
import * as K from './keyring.js';
import * as R from './records.js';

// Every entry's signature chain is verified by the caller (pipeline steps 1–4); `seq` is the server's.
export type HeldRow = { seq: number; record: R.RecordEnvelope; ctx: R.AuthorContext };
export type HeldStub = { seq: number; stub: R.ChainLink; author: UserRef };
export type Held = HeldRow | HeldStub;

export type ReplayInput = {
  spaceId: string;
  entries: readonly Held[];
  self: UserRef;
  ownDevices: ReadonlySet<string>; // devices whose certificate chains to the own UMK
  uekSecret: Uint8Array;
  isRevokedAbove: (deviceId: string, devSeq: number) => boolean;
  fullResync: boolean;
  applied?: ReadonlyMap<number, R.KeyringHead>; // epoch → head an earlier run applied (final)
  knownKeys?: ReadonlyMap<number, K.Bundle>; // older keys a key_share gave (P1b-09)
  floors?: DevSeqMap; // from integrity.purgeFloors
};

export type RecordState = 'applied' | 'pending' | 'superseded' | 'skipped' | 'invalid';
export type Verdict = { state: RecordState; reason?: string };
export type WarningCode = 'W5' | 'W9' | 'W10' | 'W14' | 'W15' | 'W16' | 'W20' | 'W22';
export type ReplayWarning = { code: WarningCode; deviceIds: string[]; recordIds: string[] };
export type AppliedEpoch = {
  record: R.ChainLink;
  payload: K.EpochPayload;
  state: K.KeyringState;
  bundle?: K.Bundle; // the EK / HK this client holds for that epoch
};
export type ReplayStart = { applied: AppliedEpoch; keys: ReadonlyMap<number, K.Bundle> };
export type ReplayResult = {
  chain: AppliedEpoch[];
  records: Map<string, Verdict>; // key: `${recordId}/${version}`, rows only
  verdicts: Map<string, Verdict>; // key: record_hash, rows only
  warnings: ReplayWarning[];
  skippedRoleChanges: K.CoveredRecord<K.MembershipPayload>[];
};

type Row = HeldRow & { link: R.ChainLink; author: UserRef };
type Entry = { seq: number; link: R.ChainLink; author: UserRef; row?: Row };
type Er = { row: Row; inner: R.RecordInner; payload: K.EpochPayload };
type Opened = { inner: R.RecordInner; key: Uint8Array };
type Rc = K.CoveredRecord<K.MembershipPayload> & { row: Row };
type Ks = K.CoveredRecord<K.KeySharePayload> & { row: Row };
type At = { roleChanges: Rc[]; keyShares: Ks[] };
type Decision =
  | { kind: 'withdrawn' | 'not_admin' | 'incomplete' | 'no_key' }
  | { kind: 'invalid'; reason: string }
  | { kind: 'valid'; next: K.NextState; bundle: K.Bundle; covered: K.Covered };

const KINDS = new Set<unknown>(['membership', 'epoch', 'key_share', 'member_list']);
const headKey = (h: R.KeyringHead) => `${h.recordId}:${String(h.version)}:${h.hash}`;
const headOf = (c: Er) => headKey(R.keyringHeadOf(c.row.link));
const idOf = (l: R.ChainLink) => `${l.recordId}/${String(l.version)}`;
export const recordHashOf = (l: R.ChainLink) => R.keyringHeadOf(l).hash;
const compare = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
const keyList = (b: K.Bundle | undefined) => (b === undefined ? [] : b.hk ? [b.ek, b.hk] : [b.ek]);
const lost = (v: Verdict | undefined) => v?.state === 'skipped' || v?.state === 'superseded';
const isKeyring = (p: unknown) =>
  typeof p === 'object' && p !== null && KINDS.has(Reflect.get(p, 'kind'));

function parsed(payload: unknown, keyClass: K.KeyClass = 'ek'): K.KeyringPayload | undefined {
  try {
    return K.parseKeyringPayload(payload, keyClass);
  } catch (e) {
    if (e instanceof R.RecordError) return undefined;
    throw e;
  }
}

class Replayer {
  readonly entries: Entry[];
  readonly rows: Row[];
  readonly ers: Er[] = [];
  private readonly byDev = new Map<string, Map<number, Entry>>();
  private readonly byHead = new Map<string, Er>();
  private readonly erOf = new Map<Row, Er>();
  private readonly onTop: ReturnType<typeof stubsOnTop>;
  private readonly states = new Map<Row, Verdict>();
  private readonly inners = new Map<Row, R.RecordInner>();
  private readonly keyring = new Set<Row>();
  private readonly warnings: ReplayWarning[] = [];
  private readonly chain: AppliedEpoch[] = [];
  private readonly skipped: Rc[] = [];
  private readonly bundles = new Map<Er, K.Bundle | undefined>();
  keys = new Map<number, K.Bundle>();

  constructor(readonly input: ReplayInput) {
    this.entries = input.entries
      .map((h): Entry => {
        if ('stub' in h) return { seq: h.seq, link: h.stub, author: h.author };
        const { userId, serverName } = h.ctx.author;
        const row = { ...h, link: R.chainLinkOf(h.record), author: { userId, serverName } };
        return { seq: h.seq, link: row.link, author: row.author, row };
      })
      .sort((a, b) => a.seq - b.seq || compare(idOf(a.link), idOf(b.link)));
    this.rows = this.entries.flatMap((e) => (e.row ? [e.row] : []));
    for (const e of this.entries) {
      const dev = this.byDev.get(e.link.authorDeviceId) ?? new Map<number, Entry>();
      this.byDev.set(e.link.authorDeviceId, dev);
      if (!dev.has(e.link.devSeq) || e.row) dev.set(e.link.devSeq, e);
    }
    const kPub = K.kPub(input.spaceId);
    for (const row of this.rows) {
      const o = this.open(row, [kPub]);
      if (o === 'closed' || o === 'newer') continue;
      const payload = o === 'garbled' ? undefined : parsed(o.inner.payload, 'k_pub');
      if (payload?.kind !== 'epoch') {
        this.reject(row, 'W10', 'bad_payload'); // only epoch records live under K_pub
        continue;
      }
      const er = { row, inner: (o as Opened).inner, payload };
      this.ers.push(er);
      this.erOf.set(row, er);
      this.byHead.set(headOf(er), er);
    }
    for (const er of this.ers)
      for (const r of [er.row, ...this.batchOf(er).rows]) this.keyring.add(r);
    this.onTop = stubsOnTop(
      this.entries.map((e) => ({ link: e.link, stub: !e.row })),
      input.floors,
      false,
    );
  }

  // verifyRecord again, with write rights left to replay; only a wrong key or a bad inner is mapped.
  open(row: Row, keys: readonly Uint8Array[]): Opened | 'closed' | 'garbled' | 'newer' {
    if (keys.length === 0) return 'closed';
    try {
      const r = R.verifyRecord(row.record, { ...row.ctx, canWrite: () => true, keys });
      if (r.status !== 'verified') return 'newer';
      return { inner: r.inner, key: keys[r.keyIndex] as Uint8Array };
    } catch (e) {
      if (e instanceof R.RecordError && e.code === 'bad_ciphertext') return 'closed';
      if (e instanceof R.RecordError && e.code === 'bad_payload') return 'garbled';
      throw e;
    }
  }

  // A bundle sealed to us that does not open leaves the epoch without a key (pending, never a guess).
  bundleFor(er: Er): K.Bundle | undefined {
    const { self, uekSecret, spaceId, knownKeys } = this.input;
    const mine = er.payload.sealed.find((s) => K.memberKey(s) === K.memberKey(self));
    if (mine && !this.bundles.has(er))
      try {
        this.bundles.set(er, K.openBundle(uekSecret, spaceId, er.row.link.epoch, self, mine));
      } catch (e) {
        if (!(e instanceof HpkeError || e instanceof K.KeyringError)) throw e;
        this.bundles.set(er, undefined);
      }
    return this.bundles.get(er) ?? knownKeys?.get(er.row.link.epoch);
  }

  mark(row: Row, state: RecordState, reason?: string) {
    this.states.set(row, reason === undefined ? { state } : { state, reason });
  }

  warn(code: WarningCode, links: R.ChainLink[]) {
    const deviceIds = [...new Set(links.map((l) => l.authorDeviceId))];
    this.warnings.push({ code, deviceIds, recordIds: links.map((l) => l.recordId) });
  }

  reject(row: Row, code: 'W10' | 'W14', reason: string = code) {
    this.mark(row, 'invalid', reason);
    this.warn(code, [row.link]);
  }

  private held(d: string, n: number, floor = this.input.floors?.[d] ?? 0) {
    for (let s = floor + 1; s <= n; s++) if (!this.byDev.get(d)?.has(s)) return false;
    return true;
  }

  // The batch: the device's run of consecutive dev_seq at the epoch record's epoch just below it.
  batchOf(er: Er): { rows: Row[]; stubs: Entry[]; gap: boolean } {
    const dev = this.byDev.get(er.row.link.authorDeviceId);
    const rows: Row[] = [];
    const stubs: Entry[] = [];
    let gap = false;
    for (let s = er.row.link.devSeq - 1; s >= 1; s--) {
      const e = dev?.get(s);
      gap = !e;
      if (!e || e.link.epoch !== er.row.link.epoch || (e.row && this.erOf.has(e.row))) break;
      if (e.row) rows.unshift(e.row);
      else stubs.push(e);
    }
    return { rows, stubs, gap };
  }

  private isWithdrawal(row: Row, versionOne: Entry): boolean {
    if (
      versionOne.link.version !== 1 ||
      row.link.recordId !== versionOne.link.recordId ||
      row.link.version < 2 ||
      row.link.authorDeviceId !== versionOne.link.authorDeviceId
    )
      return false;
    const floor = this.input.floors?.[row.link.authorDeviceId] ?? 0;
    const copies = this.entries.filter(
      (entry) =>
        entry.link.recordId === row.link.recordId &&
        entry.link.authorDeviceId === row.link.authorDeviceId,
    );
    const validVersion = (version: number, visiting = new Set<number>()): boolean => {
      if (version === 1) return copies.some((entry) => entry.link.version === 1);
      if (visiting.has(version)) return false;
      const previous = copies.filter((entry) => entry.link.version === version - 1);
      if (previous.length === 0)
        return copies
          .filter((entry) => entry.link.version === version)
          .every((entry) => entry.link.devSeq <= floor);
      const next = new Set(visiting).add(version);
      return previous.every(
        (entry) => entry.link.devSeq <= floor || validVersion(version - 1, next),
      );
    };
    if (row.link.version > 2 && !validVersion(row.link.version)) return false;
    const at = this.chain.find((epoch) => epoch.state.epoch === row.link.epoch);
    if (
      !at?.state.members.has(K.memberKey(row.author)) ||
      this.input.isRevokedAbove(row.link.authorDeviceId, row.link.devSeq)
    )
      return false;
    const ek = this.keys.get(row.link.epoch)?.ek;
    if (!ek) return false;
    const opened = this.open(row, [ek]);
    return typeof opened !== 'string' && opened.inner.deleted && opened.inner.payload === null;
  }

  private withdrawn(stub: Entry): boolean {
    if (stub.link.version !== 1) return false;
    return this.rows.some((row) => this.isWithdrawal(row, stub));
  }

  decide(c: Er, stateAtE: K.KeyringState, parent: R.ChainLink | null, at: At): Decision {
    const { link } = c.row;
    const { rows, stubs, gap } = this.batchOf(c);
    if (stubs.some((s) => this.withdrawn(s))) return { kind: 'withdrawn' };
    const isAdmin = (u: UserRef) => stateAtE.members.get(K.memberKey(u))?.role === 'admin';
    if (parent && !isAdmin(c.row.author)) return { kind: 'not_admin' };
    const seen = c.inner.seen;
    const covers = (r: { authorDeviceId: string; devSeq: number }) =>
      r.devSeq <= (seen[r.authorDeviceId] ?? 0);
    const adminStub = this.onTop.some((s) => {
      const e = this.byDev.get(s.authorDeviceId)?.get(s.devSeq);
      return e?.link.epoch === stateAtE.epoch && covers(s) && isAdmin(e.author);
    });
    const complete =
      stubs.length === 0 &&
      !adminStub &&
      this.held(link.authorDeviceId, link.devSeq - 1) &&
      Object.entries(seen).every(([d, n]) => this.held(d, n));
    if (!complete) return { kind: 'incomplete' };
    const bundle = this.bundleFor(c);
    if (!bundle) return { kind: 'no_key' };
    // A floor may hide a withheld record: what needed one is never judged invalid.
    const floored = gap || !Object.entries(seen).every(([d, n]) => this.held(d, n, 0));
    const invalid = (reason: string) =>
      floored ? ({ kind: 'incomplete' } as const) : ({ kind: 'invalid', reason } as const);
    if (link.version !== 1 || c.inner.deleted) return invalid('not_in_transition');
    const records: K.Transition['records'] = [];
    for (const row of rows) {
      const o = this.open(row, [bundle.ek]);
      if (typeof o === 'string' || row.link.version !== 1 || o.inner.deleted)
        return invalid('not_in_transition');
      const p = parsed(o.inner.payload);
      if (p?.kind !== 'membership' && p?.kind !== 'member_list') return invalid('bad_payload');
      records.push({ header: row.link, payload: p, key: o.key });
    }
    const covered = {
      roleChanges: at.roleChanges.filter(covers),
      keyShares: at.keyShares.filter(covers),
    };
    const key = K.kPub(this.input.spaceId);
    const epochRecord = { header: link, payload: c.payload, key, keyringHead: c.inner.keyringHead };
    const t = { author: c.row.author, ek: bundle.ek, records, epochRecord, covered };
    const v = parent ? K.validateTransition(stateAtE, parent, t) : K.validateGenesis(t);
    if (!v.valid) return invalid(v.reason);
    return { kind: 'valid', next: { state: v.state, skipped: v.skipped }, bundle, covered };
  }

  private settleBatch(c: Er, state: RecordState, reason?: string) {
    this.mark(c.row, state, reason);
    for (const row of this.batchOf(c).rows)
      this.mark(row, state === 'pending' ? state : 'superseded');
  }

  pend(c: Er, kind: string) {
    this.settleBatch(c, 'pending', kind);
    if (kind === 'incomplete' && this.input.fullResync) this.warn('W5', [c.row.link]);
  }

  // crypto-spec § Roles and leaving: the keyring records at e outside any transition.
  private classifyAt(e: number, state: K.KeyringState, batch: ReadonlySet<Row>): At {
    const at: At = { roleChanges: [], keyShares: [] };
    const bundle = this.keys.get(e);
    for (const row of this.rows) {
      const { link } = row;
      if (link.epoch !== e || link.version !== 1 || this.erOf.has(row) || batch.has(row)) continue;
      const o = this.open(row, keyList(bundle));
      if (typeof o === 'string') continue; // finish() judges what this key does not open
      this.inners.set(row, o.inner);
      if (!isKeyring(o.inner.payload)) {
        this.mark(row, 'applied');
        continue;
      }
      this.keyring.add(row);
      const p = o.key === bundle?.ek && !o.inner.deleted ? parsed(o.inner.payload) : undefined;
      const role = state.members.get(K.memberKey(row.author))?.role;
      const base = { author: row.author, authorDeviceId: link.authorDeviceId, devSeq: link.devSeq };
      if (p?.kind === 'key_share' && role === 'admin')
        at.keyShares.push({ ...base, payload: p, row });
      else if (p?.kind !== 'membership') this.reject(row, 'W10');
      else if (p.action === 'role' && role === 'admin' && p.historyFrom === undefined)
        at.roleChanges.push({ ...base, payload: p, row });
      else if (
        p.action === 'remove' &&
        K.memberKey(p) === K.memberKey(row.author) &&
        p.role === role &&
        p.historyFrom === undefined
      )
        this.mark(row, 'applied', 'leave');
      else this.reject(row, 'W14');
    }
    return at;
  }

  private applyBatch(er: Er | undefined): Set<Row> {
    const rows = er ? [er.row, ...this.batchOf(er).rows] : [];
    for (const row of rows) this.mark(row, 'applied');
    return new Set(rows);
  }

  // crypto-spec § Concurrent transitions, the one copy of the winner rule.
  run(start: ReplayStart, final: ReadonlyMap<number, R.KeyringHead>) {
    this.keys = new Map(start.keys);
    let cur = start.applied;
    const startHead = headKey(R.keyringHeadOf(cur.record));
    let batch = this.applyBatch(this.ers.find((c) => headOf(c) === startHead));
    this.chain.push(cur);
    for (;;) {
      const e = cur.state.epoch;
      const at = this.classifyAt(e, cur.state, batch);
      const head = headKey(R.keyringHeadOf(cur.record));
      const decided = this.ers
        .filter((c) => c.row.link.epoch === e + 1 && c.inner.keyringHead)
        .filter((c) => headKey(c.inner.keyringHead as R.KeyringHead) === head)
        .map((c) => ({ c, d: this.decide(c, cur.state, cur.record, at) }));
      const pick = final.get(e + 1);
      const isFinal = (c: Er) => pick !== undefined && headOf(c) === headKey(pick);
      // An own-chain or earlier-run pick that may still be valid holds the decision (§ Genesis).
      const holds = ['valid', 'incomplete', 'no_key'];
      const pinned = decided.findIndex(({ c, d }) => isFinal(c) && holds.includes(d.kind));
      const stop = pinned >= 0 ? pinned : decided.findIndex(({ d }) => holds.includes(d.kind));
      const top = decided[stop];
      const winner = top?.d.kind === 'valid' ? { c: top.c, d: top.d } : undefined;
      for (const [i, { c, d }] of decided.entries()) {
        if (d.kind === 'withdrawn') this.settleBatch(c, 'superseded', 'withdrawn');
        else if (d.kind === 'not_admin' || d.kind === 'invalid') {
          this.settleBatch(c, 'skipped', d.kind === 'invalid' ? d.reason : 'author_not_admin');
          this.warn('W10', [c.row.link]);
        } else if (!winner) this.pend(c, d.kind === 'valid' ? 'awaiting_lower_seq' : d.kind);
        else if (i < stop) {
          this.settleBatch(c, 'superseded', 'lower_seq_rival');
          this.warn('W16', [c.row.link, winner.c.row.link]);
        } else if (i > stop) this.settleBatch(c, 'superseded');
      }
      const live = decided.filter(({ d }) => d.kind !== 'withdrawn').map(({ c }) => c.row.link);
      for (const dev of new Set(live.map((l) => l.authorDeviceId))) {
        const mine = live.filter((l) => l.authorDeviceId === dev);
        if (mine.length > 1) this.warn('W9', mine);
      }

      const covered = winner?.d.covered;
      const coveredList: unknown[] = covered ? [...covered.roleChanges, ...covered.keyShares] : [];
      const skippedNow = winner?.d.next.skipped ?? [];
      for (const r of [...at.roleChanges, ...at.keyShares]) {
        if (!covered) this.mark(r.row, 'pending', 'awaiting_transition');
        else if (!coveredList.includes(r)) this.mark(r.row, 'superseded', 'not_covered');
        else this.mark(r.row, skippedNow.includes(r as Rc) ? 'skipped' : 'applied');
      }
      if (!winner) return;
      this.skipped.push(...(skippedNow as Rc[]));
      this.keys.set(e + 1, winner.d.bundle);
      const { c, d } = winner;
      cur = { record: c.row.link, payload: c.payload, state: d.next.state, bundle: d.bundle };
      this.chain.push(cur);
      batch = this.applyBatch(c);
    }
  }

  // crypto-spec § Genesis: the chain its own user's records name, or null when none names one.
  ownChain(): Map<number, R.KeyringHead> | 'missing' {
    const { ownDevices, isRevokedAbove } = this.input;
    const named = new Map<string, Er>();
    for (const row of this.rows) {
      const { authorDeviceId: dev, devSeq, epoch } = row.link;
      if (!ownDevices.has(dev) || isRevokedAbove(dev, devSeq)) continue;
      const at = this.ers.filter((c) => c.row.link.epoch === epoch).map((c) => this.bundleFor(c));
      const keys = [...at, this.input.knownKeys?.get(epoch)].flatMap(keyList);
      const o = this.erOf.get(row) ?? this.open(row, keys);
      const head = typeof o === 'string' ? null : o.inner.keyringHead;
      if (!head) continue;
      const target = this.byHead.get(headKey(head));
      if (!target) return 'missing';
      named.set(headOf(target), target);
    }
    const chain = new Map<number, R.KeyringHead>();
    const byHeight = [...named.values()].sort(
      (a, b) => b.row.link.epoch - a.row.link.epoch || a.row.seq - b.row.seq,
    );
    const onChain = new Set<Er>();
    for (let er = byHeight[0]; er;) {
      onChain.add(er);
      chain.set(er.row.link.epoch, R.keyringHeadOf(er.row.link));
      const h = er.inner.keyringHead;
      if (!h && er.row.link.epoch === 0) {
        const off = byHeight.filter((n) => !onChain.has(n)).map((n) => n.row.link);
        if (off.length > 0) this.warn('W16', [er.row.link, ...off]);
        return chain;
      }
      if (!h) return 'missing';
      const parent = this.byHead.get(headKey(h));
      if (!parent || parent.row.link.epoch >= er.row.link.epoch) return 'missing';
      er = parent;
    }
    return chain;
  }

  finish(startEpoch: number) {
    const top = this.chain.at(-1)?.state.epoch ?? -1;
    const byEpoch = [...this.ers].sort((a, b) => a.row.link.epoch - b.row.link.epoch);
    for (const c of byEpoch) {
      if (this.states.has(c.row) || c.row.link.epoch <= startEpoch) continue;
      const h = c.inner.keyringHead;
      const parent = h ? this.byHead.get(headKey(h)) : undefined;
      const ps = parent && this.states.get(parent.row);
      if (parent && lost(ps)) {
        this.settleBatch(c, 'superseded', 'parent_not_applied');
        this.warn('W16', [c.row.link, parent.row.link]);
      } else if (!h || ps?.state === 'applied') {
        this.settleBatch(c, 'skipped', h ? 'epoch_mismatch' : 'keyring_head_mismatch');
        this.warn('W10', [c.row.link]);
      } else this.settleBatch(c, 'pending');
    }
    for (const row of this.rows) {
      if (this.states.has(row) || this.erOf.has(row) || row.link.epoch < startEpoch) continue;
      if (this.withdrawal(row)) continue;
      const x = row.link.epoch;
      const bundle = this.keys.get(x);
      const o = x <= top ? this.open(row, keyList(bundle)) : 'closed';
      if (o === 'garbled') this.mark(row, 'invalid', 'bad_payload');
      else if (o === 'newer') this.mark(row, 'pending', 'newer_format');
      else if (o !== 'closed' && isKeyring(o.inner.payload)) this.reject(row, 'W10');
      else if (o !== 'closed') {
        this.inners.set(row, o.inner);
        this.mark(row, 'applied');
      } else if (x > top) this.mark(row, 'pending', 'no_key');
      else if (this.ers.some((c) => c.row.link.epoch === x && lost(this.states.get(c.row))))
        this.mark(row, 'superseded');
      else if (bundle?.hk) this.mark(row, 'invalid', 'bad_ciphertext');
      else this.mark(row, 'pending', 'hidden');
    }
    for (const [row, inner] of this.inners) {
      const target = inner.keyringHead && this.byHead.get(headKey(inner.keyringHead));
      if (this.states.get(row)?.state !== 'applied' || !target) continue;
      const ts = this.states.get(target.row);
      if (lost(ts)) {
        this.mark(row, 'superseded', 'W20');
        this.warn('W20', [row.link, target.row.link]);
      } else if (ts?.state === 'pending') this.mark(row, 'pending', 'awaiting_transition');
    }
  }

  // crypto-spec § Keyring and epochs, withdrawal bullet: a version > 1 of a keyring record.
  private withdrawal(row: Row): boolean {
    if (row.link.version === 1) return false;
    const v1 = this.entries.filter(
      (e) => e.link.recordId === row.link.recordId && e.link.version === 1,
    );
    const own = v1.filter((e) => e.link.authorDeviceId === row.link.authorDeviceId);
    const keyringV1 = (own.length ? own : v1).filter((e) => !e.row || this.keyring.has(e.row));
    if (keyringV1.length === 0) return false;
    if (
      own.length === 0 &&
      v1.some((e) => {
        if (!e.row || this.keyring.has(e.row)) return false;
        const opened = this.open(e.row, keyList(this.keys.get(e.link.epoch)));
        return typeof opened !== 'string' && !isKeyring(opened.inner.payload);
      })
    )
      return false;
    const sameDevice = keyringV1.every((e) => e.link.authorDeviceId === row.link.authorDeviceId);
    const valid = sameDevice && keyringV1.some((entry) => this.isWithdrawal(row, entry));
    const overRow = keyringV1.some((e) => e.row);
    if (valid && overRow) {
      this.mark(row, 'skipped', 'W22');
      this.warn('W22', [row.link]);
    } else if (valid) this.mark(row, 'applied', 'withdrawal');
    else if (overRow) this.reject(row, 'W10');
    return valid || overRow;
  }

  result(): ReplayResult {
    const records = new Map([...this.states].map(([row, v]) => [idOf(row.link), v]));
    const verdicts = new Map([...this.states].map(([row, v]) => [recordHashOf(row.link), v]));
    const skippedRoleChanges = this.skipped.map(({ row: _row, ...r }) => r);
    return { chain: this.chain, records, verdicts, warnings: this.warnings, skippedRoleChanges };
  }
}

// From an explicit start (P1b-08d's admitted state): transitions into start.epoch + 1 and above.
export function replayFrom(start: ReplayStart, input: ReplayInput): ReplayResult {
  const r = new Replayer(input);
  r.run(start, input.applied ?? new Map());
  r.finish(start.applied.state.epoch);
  return r.result();
}

export function replayKeyring(input: ReplayInput): ReplayResult {
  const r = new Replayer(input);
  const own = r.ownChain();
  const zero = r.ers.filter((c) => c.row.link.epoch === 0 && c.inner.keyringHead === null);
  const ownGenesis = own === 'missing' ? undefined : own.get(0);
  const pinned = (c: Er) =>
    own !== 'missing' &&
    (ownGenesis === undefined ? own.size === 0 : headOf(c) === headKey(ownGenesis));
  const pool = zero.filter(pinned);
  let genesis: { c: Er; d: Extract<Decision, { kind: 'valid' }> } | undefined;
  for (const c of pool) {
    const d = r.decide(c, K.emptyKeyringState(), null, { roleChanges: [], keyShares: [] });
    if (d.kind === 'valid') genesis = { c, d };
    else if (d.kind === 'incomplete' || d.kind === 'no_key') r.pend(c, d.kind);
    else continue;
    break;
  }
  if (genesis) {
    const { c, d } = genesis;
    for (const other of r.ers.filter((x) => x.row.link.epoch === 0 && x !== c)) {
      r.mark(other.row, 'skipped', 'W15');
      r.warn('W15', [other.row.link]);
    }
    const { row, payload } = c;
    const applied = { record: row.link, payload, state: d.next.state, bundle: d.bundle };
    const final = new Map([...(own === 'missing' ? [] : own), ...(r.input.applied ?? [])]);
    r.run({ applied, keys: new Map([[0, d.bundle]]) }, final);
  }
  r.finish(genesis ? 0 : -1);
  return r.result();
}
