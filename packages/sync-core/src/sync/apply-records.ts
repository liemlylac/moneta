import * as C from '@moneta/crypto';
import { DeviceCert, KeyringHead, UserRef } from '@moneta/schema';
import { z } from 'zod';
import { authenticateEntry, type AuthorLookup } from '../local/authorship.js';
import { indexLinks } from '../local/chain.js';
import { signedKey } from '../local/local-store.js';
import type * as L from '../local/local-store.js';
import { compareCopies } from '../local/ordering.js';
import type { SpaceKind } from '../local/trust-store.js';
import type { ClientWarning } from '../local/warnings.js';
import { recordHashOf, settle, verifiedCopies } from './copy-judgments.js';
import type { Item, Judged, Outcome, Raw, Row, VerifiedCopy } from './copy-judgments.js';
import { assessHeldSpace } from './integrity.js';
import { readPayload } from './payload.js';
import type { decodePage } from './wire-pages.js';
import { replayWithFormatHold, type FormatHeldReplay } from './write-permission.js';

export type ApplyInput = {
  store: L.LocalStore;
  lookup: AuthorLookup;
  spaceId: string;
  spaceKind: SpaceKind; // the pinned kind
  entries: ReturnType<typeof decodePage>['entries']; // empty: re-evaluate the mirror
  cursor?: number; // committed with the outcomes
  self: C.UserRef;
  ownDevices: ReadonlySet<string>;
  uekSecret: Uint8Array;
  knownKeys?: ReadonlyMap<number, C.Bundle>;
  trustedUmks?: (user: C.UserRef) => readonly Uint8Array[]; // earlier verified UMKs
  serverMembers?: unknown;
  fullResync: boolean;
  now: number;
};

type Read = ReturnType<typeof readPayload>;
type Verified = Extract<Read, { status: 'verified' }>;

export type RecordChange =
  | ({ type: 'verified'; record: C.RecordEnvelope; author: C.UserRef } & Omit<Verified, 'status'>)
  | { type: 'stale' | 'unverified'; recordId: string };

export type ApplyResult = {
  replay: FormatHeldReplay;
  incomplete: boolean;
  judged: ReadonlyMap<string, readonly VerifiedCopy[]>; // highest first, independent of the guard
  changes: RecordChange[]; // of the committed mirror only
  warnings: ClientWarning[];
};

const Input = z.object({
  spaceId: KeyringHead.shape.recordId,
  spaceKind: z.enum(['personal', 'ledger', 'chat']),
  self: UserRef,
  cursor: z.int().nonnegative().optional(),
  fullResync: z.boolean(),
  now: z.int().nonnegative(),
});

const bytes = z.instanceof(Uint8Array);
const header = {
  ...{ spaceId: z.string(), recordId: z.string(), authorDeviceId: z.string() },
  ...{ epoch: z.number(), schemaVersion: z.number(), format: z.number() },
  ...{ version: z.number(), devSeq: z.number(), prevHash: bytes, nonce: bytes, signature: bytes },
};
const seq = z.int().nonnegative();
const time = z.string().nullable().optional();
const PageEntry = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('row'),
    record: z.object({ ...header, ciphertext: bytes.refine((b) => b.length >= 16) }),
    hints: z.object({ seq, updatedAt: time, deletedAt: time }),
  }),
  z.object({
    kind: z.literal('stub'),
    stub: z.object({ ...header, ciphertextHash: bytes }),
    hints: z.object({ seq }),
  }),
]);
const Loose = z.record(z.string(), z.unknown()).catch({});
const Unparsed = z
  .object({ record: Loose, stub: Loose, hints: Loose })
  .catch({ record: {}, stub: {}, hints: {} });
const uuid = KeyringHead.shape.recordId.nullable().catch(null);
const Hints = z
  .object({
    seq: seq.nullable().catch(null),
    recordId: uuid,
    authorDeviceId: DeviceCert.shape.deviceId.nullable().catch(null),
  })
  .catch({ seq: null, recordId: null, authorDeviceId: null });

type Kind = NonNullable<Verified['inner']['payload']>['kind'];

const KEYRING_KINDS = new Set(['membership', 'epoch', 'key_share', 'member_list']);
const isRow = (item: Item): item is Row => 'ciphertext' in item.entry;
const isKeyringKind = (kind: Kind | undefined) => !!kind && KEYRING_KINDS.has(kind);
const at = (recordId: string, version: number) => `${recordId}/${String(version)}`;
const millis = (text: string | null | undefined) => {
  const ms = Date.parse(text ?? '');
  return Number.isNaN(ms) ? null : ms;
};
const userOf = ({ userId, serverName }: C.UserRef) => ({ userId, serverName });
type Copy = Pick<Raw, 'entry' | 'seq' | 'receivedAt'>;
function reject(rejected: Map<string, L.Rejection>, copy: Copy, reason: string) {
  const { entry, receivedAt } = copy;
  const key = signedKey(entry);
  if (rejected.get(key)?.reason !== reason)
    rejected.set(key, { ...Hints.parse({ ...entry, seq: copy.seq }), reason, receivedAt });
}

// Held copies first: on an equivocation the earliest trusted one stays.
function collect(input: ApplyInput, held: L.SpaceData): Raw[] {
  const local = { updatedAt: null, deletedAt: null };
  const offender = (raw: Raw) =>
    Number(held.rejected.get(signedKey(raw.entry))?.reason === 'equivocation');
  const winners = [...held.winners.values()].map((w): Raw => ({
    ...w,
    entry: w.record,
    source: 'winner',
  }));
  const queued = held.queue.map((q): Raw => ({
    ...local,
    entry: q.record,
    source: 'queue',
    seq: null,
    receivedAt: q.queuedAt,
  }));
  const kept = [
    ...held.evidence.map((e): Raw => {
      const entry = e.kind === 'stub' ? e.stub : e.record;
      return {
        ...local,
        updatedAt: e.updatedAt ?? null,
        entry,
        source: 'evidence',
        seq: e.seq,
        receivedAt: e.receivedAt,
      };
    }),
    ...held.deferred.map((d): Raw => ({ ...local, ...d, entry: d.record, source: 'deferred' })),
  ].sort((a, b) => offender(a) - offender(b) || a.receivedAt - b.receivedAt);
  return [...winners, ...queued, ...kept];
}

function incoming(input: ApplyInput, rejected: Map<string, L.Rejection>): Raw[] {
  const { entries, spaceId, now: receivedAt } = input;
  return (entries as readonly unknown[]).flatMap((raw, i): Raw[] => {
    const parsed = PageEntry.safeParse(raw);
    const entry = parsed.data?.kind === 'row' ? parsed.data.record : parsed.data?.stub;
    if (!parsed.success || entry?.spaceId !== spaceId) {
      const { record, stub, hints } = Unparsed.parse(raw);
      const named = Hints.parse({ ...record, ...stub, ...hints });
      const where = named.seq ?? `${String(input.cursor)}.${String(i)}`;
      const key = `malformed/${String(where)}/${String(named.recordId)}`;
      if (!rejected.has(key)) rejected.set(key, { ...named, reason: 'malformed', receivedAt });
      return [];
    }
    const hints = parsed.data.kind === 'row' ? parsed.data.hints : undefined;
    const base = { source: 'new' as const, seq: parsed.data.hints.seq, receivedAt };
    const times = { updatedAt: millis(hints?.updatedAt), deletedAt: millis(hints?.deletedAt) };
    return [{ entry, ...base, ...times }];
  });
}

// A row replaces its own stub, a served copy replaces a queued one; otherwise the first stays.
function merge(items: Map<string, Item>, next: Item) {
  const prior = items.get(next.hash);
  if (!prior) items.set(next.hash, next);
  else if ((isRow(next) && !isRow(prior)) || (prior.source === 'queue' && next.seq !== null))
    items.set(next.hash, next);
  else if (next.source === 'new' && isRow(next)) {
    const { seq: served, updatedAt, deletedAt } = next;
    items.set(next.hash, { ...prior, seq: served, updatedAt, deletedAt });
  }
}

async function authenticate(
  input: ApplyInput,
  raws: readonly Raw[],
  rejected: Map<string, L.Rejection>,
) {
  const items = new Map<string, Item>();
  const unjudged: Raw[] = [];
  const revoked = new Set<string>();
  const lookup = input.entries.length
    ? input.lookup
    : {
        held: (id: string) => input.lookup.held(id),
        fetch: () => Promise.resolve(undefined),
      };
  for (const raw of raws) {
    const result = await authenticateEntry(raw.entry, lookup);
    if (result.status === 'authenticated') {
      const { link, ctx } = result;
      merge(items, { ...raw, link, ctx, hash: C.keyringHeadOf(link).hash });
      continue;
    }
    // A held copy the client can no longer check stays; a revocation cutoff is definite.
    if (result.reason === 'revoked_device') revoked.add(signedKey(raw.entry));
    if (raw.source !== 'new') unjudged.push(raw);
    if (raw.source === 'new' || result.reason === 'revoked_device')
      reject(rejected, raw, result.reason);
  }
  return { items: [...items.values()], unjudged, revoked };
}

function replayOf(input: ApplyInput, held: L.SpaceData, items: readonly Item[]) {
  const contexts = new Map(items.map((item) => [item.link.authorDeviceId, item.ctx]));
  const isRevokedAbove = (authorDeviceId: string, devSeq: number) => {
    const ctx = contexts.get(authorDeviceId);
    const link = { authorDeviceId, devSeq };
    return !!ctx && !C.withinRevocationCutoff(ctx.revocation, ctx.author, input.spaceId, link);
  };
  // crypto-spec § Concurrent transitions: a writer applies its own write only once it pulls it back.
  const entries = items.flatMap((item): C.Held[] => {
    const { seq: served } = item;
    if (served === null) return [];
    if (isRow(item)) return [{ seq: served, record: item.entry, ctx: item.ctx }];
    return [{ seq: served, stub: item.link, author: userOf(item.ctx.author) }];
  });
  const { spaceId, self, ownDevices, uekSecret, fullResync, knownKeys, serverMembers } = input;
  const members = Array.isArray(serverMembers) ? (serverMembers as unknown[]) : [serverMembers];
  const replay = replayWithFormatHold({
    ...{ spaceId, self, ownDevices, uekSecret, fullResync, entries, isRevokedAbove },
    applied: held.appliedHeads,
    ...(knownKeys ? { knownKeys } : {}),
    ...(serverMembers === undefined ? {} : { serverMembers: members }),
  });
  return { replay, isRevokedAbove };
}

function judge(input: ApplyInput, replay: FormatHeldReplay, rows: readonly Row[]) {
  const read = (row: Row, verdict: C.Verdict | undefined, targetKind?: Kind) => {
    const keys = replay.history.get(row.entry.epoch)?.bundle;
    const author = userOf(row.ctx.author);
    return readPayload(
      { status: 'authenticated', entry: row.entry, link: row.link, ctx: row.ctx },
      {
        ...{ spaceKind: input.spaceKind, verdict, canWrite: () => true },
        ...(keys ? { keys } : {}),
        ...(targetKind ? { targetKind } : {}),
        trustedUmks: [row.ctx.author.umkPub, ...(input.trustedUmks?.(author) ?? [])],
      },
    );
  };
  const plain = new Map(rows.map((row) => [row, read(row, undefined)]));
  const innerOf = (row: Row) => {
    const first = plain.get(row) as Read;
    return first.status === 'verified' ? first.inner : undefined;
  };
  // A target's kind comes from accepted copies, so keyring copies go first and deletions last.
  const rank = (row: Row) => {
    const inner = innerOf(row);
    if (inner?.deleted) return 2;
    return isKeyringKind(inner?.payload?.kind) ? 0 : 1;
  };
  const tip = Math.max(-1, ...replay.history.keys());

  const member = (epoch: number, user: C.UserRef) =>
    replay.history.get(epoch)?.state.members.get(C.memberKey(user));

  const judgeRow = (row: Row, targetKind: Kind | undefined): Judged => {
    const { epoch, version } = row.entry;
    const inner = innerOf(row);
    const payload = inner?.payload;
    const keyring = isKeyringKind(payload?.kind);
    const verdict = replay.verdicts.get(row.hash);
    // The replay refuses later versions of an id that anyone's `epoch` payload borrowed.
    const borrowedId =
      verdict?.reason === 'W10' && version > 1 && !keyring && !isKeyringKind(targetKind);
    const reading = read(row, borrowedId ? undefined : verdict, targetKind);
    const done = (outcome: Outcome): Judged => ({ row, outcome, ...(inner ? { inner } : {}) });
    const refused = done({ status: 'rejected', reason: 'no_write_rights' });
    if (reading.status === 'invalid') return done({ status: 'rejected', reason: reading.reason });
    if (version > 1 && isKeyringKind(targetKind) && !inner?.deleted)
      return done({ status: 'rejected', reason: 'bad_payload' });
    const accepted = done(
      reading.status === 'verified'
        ? { status: 'verified', checked: true, read: reading }
        : { status: reading.status, checked: true },
    );
    // A keyring record, or one of a transition that lost: its author held the state before it.
    const lost = !inner && (reading.status === 'superseded' || reading.status === 'skipped');
    if (keyring || lost) {
      const states = [epoch, epoch - 1].filter((e) => replay.history.has(e));
      const waits = reading.status === 'pending_key';
      if (states.length === 0 || (keyring && waits)) return done({ status: 'deferred' });
      const leaves =
        payload?.kind === 'membership' &&
        payload.action === 'remove' &&
        C.memberKey(payload) === C.memberKey(row.ctx.author);
      const allowed = states.some((e) => {
        const role = member(e, row.ctx.author)?.role;
        return role === 'admin' || (role !== undefined && (leaves || lost));
      });
      return allowed ? accepted : refused;
    }
    if (!replay.history.has(epoch)) {
      // crypto-spec § Record format: membership is checked at the re-run after the upgrade.
      const future = reading.status === 'newer_format' && epoch > tip;
      return done(future ? { status: 'newer_format', checked: false } : { status: 'deferred' });
    }
    return member(epoch, row.ctx.author) ? accepted : refused;
  };
  return { rank, judgeRow };
}

function decide(
  input: ApplyInput,
  before: L.SpaceData,
  draft: L.SpaceData,
  replay: FormatHeldReplay,
  rows: readonly Row[],
  offenders: ReadonlySet<string>,
  chained: (row: Row) => boolean,
  revoked: ReadonlySet<string>,
) {
  const { rank, judgeRow } = judge(input, replay, rows);
  const records = new Map<string, Judged[]>();
  const kinds = new Map<string, Kind>();
  const judgeOne = (row: Row): Judged => {
    const { recordId } = row.entry;
    const judged = judgeRow(row, kinds.get(recordId));
    let outcome: Outcome = offenders.has(row.hash)
      ? { status: 'rejected', reason: 'equivocation' }
      : judged.outcome;
    if (outcome.status !== 'rejected' && !chained(row)) outcome = { status: 'deferred' };
    const held = draft.winners.get(recordId);
    // Missing keys never downgrade what was verified.
    const unreadable = outcome.status === 'pending_key' || outcome.status === 'hidden';
    if (row.source === 'winner' && held?.state === 'verified' && unreadable)
      outcome = { status: 'verified', checked: false };
    const kind = judged.inner?.payload?.kind;
    const accepted = outcome.status !== 'rejected' && outcome.status !== 'deferred';
    if (kind && accepted && !isKeyringKind(kinds.get(recordId))) kinds.set(recordId, kind);
    return { ...judged, outcome };
  };
  const ranked = [...rows].sort((a, b) => rank(a) - rank(b));
  const byRow = new Map(ranked.map((row) => [row, judgeOne(row)]));
  const all = rows.map((row) => byRow.get(row) as Judged);
  const refused = new Set(revoked);
  for (const copy of all) {
    const { row, outcome } = copy;
    const { recordId } = row.entry;
    if (outcome.status === 'rejected') {
      if (row.source === 'winner') draft.winners.delete(recordId);
      refused.add(signedKey(row.entry));
      const guard = before.versions.get(recordId);
      if (
        row.source !== 'evidence' ||
        (!before.winners.has(recordId) &&
          guard?.version === row.entry.version &&
          guard.authorDeviceId === row.entry.authorDeviceId)
      )
        reject(draft.rejected, row, outcome.reason);
    } else if (outcome.status !== 'deferred') {
      draft.rejected.delete(signedKey(row.entry));
      records.set(recordId, [...(records.get(recordId) ?? []), copy]);
    }
  }
  const winners = new Map<string, Judged>();
  const judged = new Map<string, VerifiedCopy[]>();
  for (const [recordId, copies] of records) {
    copies.sort((a, b) => compareCopies(b.row.entry, a.row.entry));
    const verified = verifiedCopies(copies);
    if (verified.length) judged.set(recordId, verified);
    const winner = settle(before, draft, recordId, copies, refused);
    if (winner) winners.set(recordId, winner);
  }
  return { all, winners, judged };
}

// Everything that is not a winner stays as deferred (retried) or as evidence (accounting).
function retain(draft: L.SpaceData, items: readonly Item[], deferred: ReadonlySet<string>) {
  const winners = new Set([...draft.winners.values()].map((w) => recordHashOf(w.record)));
  for (const item of items) {
    const { seq: served, receivedAt, hash, updatedAt } = item;
    // A queued copy the server has not served has no seq: the queue itself keeps it.
    if (served === null || (isRow(item) && winners.has(hash))) continue;
    const base = { seq: served, receivedAt, ...(updatedAt === null ? {} : { updatedAt }) };
    if (!isRow(item))
      draft.evidence.push({ ...base, kind: 'stub', stub: item.entry as C.StubEnvelope });
    else if (deferred.has(hash)) draft.deferred.push({ ...base, record: item.entry });
    else draft.evidence.push({ ...base, kind: 'record', record: item.entry });
  }
}

function restore(draft: L.SpaceData, unjudged: readonly Raw[], revoked: ReadonlySet<string>) {
  for (const { entry, source, seq: served, receivedAt, updatedAt } of unjudged) {
    const gone = revoked.has(signedKey(entry));
    const winner = source === 'winner' && draft.winners.get(entry.recordId)?.record === entry;
    if (served === null || winner) continue;
    const base = { seq: served, receivedAt, ...(updatedAt === null ? {} : { updatedAt }) };
    if (!('ciphertext' in entry)) draft.evidence.push({ ...base, kind: 'stub', stub: entry });
    else if (source === 'deferred' && !gone) draft.deferred.push({ ...base, record: entry });
    else draft.evidence.push({ ...base, kind: 'record', record: entry });
  }
}

function changesOf(
  before: L.SpaceData,
  after: L.SpaceData,
  winners: ReadonlyMap<string, Judged>,
): RecordChange[] {
  const ids = new Set([...before.winners.keys(), ...after.winners.keys()]);
  return [...ids].flatMap((recordId): RecordChange[] => {
    const [was, is] = [before.winners.get(recordId), after.winners.get(recordId)];
    const same = was && is && signedKey(was.record) === signedKey(is.record);
    if (same && was.state === is.state) return [];
    const won = winners.get(recordId);
    const read = won && 'read' in won.outcome ? won.outcome.read : undefined;
    if (is?.state === 'verified' && won && read) {
      const { inner, keyClass } = read;
      const author = userOf(won.row.ctx.author);
      return [{ type: 'verified', record: is.record, author, inner, keyClass }];
    }
    if (is?.state === 'newer_format') return [{ type: 'stale', recordId }];
    const shown = was?.state === 'verified' || was?.state === 'newer_format';
    return shown ? [{ type: 'unverified', recordId }] : [];
  });
}

function assess(
  input: ApplyInput,
  replay: FormatHeldReplay,
  items: readonly Item[],
  judged: readonly Judged[],
  conflicts: ReturnType<typeof indexLinks>['conflicts'],
  isRevokedAbove: (deviceId: string, devSeq: number) => boolean,
) {
  const offending = new Set(conflicts.map((c) => C.keyringHeadOf(c.offending).hash));
  const inners = new Map(
    judged.flatMap(({ row, outcome, inner }) =>
      inner && outcome.status !== 'rejected' ? [[row.hash, inner] as const] : [],
    ),
  );
  const held = items.filter((item) => !offending.has(item.hash));
  const entries = held.map((item) => {
    const inner = inners.get(item.hash);
    return { link: item.link, stub: !isRow(item), ...(inner ? { inner } : {}) };
  });
  const usable = new Set(
    judged.flatMap(({ row, outcome }) => (outcome.status === 'deferred' ? [] : [row.hash])),
  );
  const checkpoints = held.filter(
    (i) => usable.has(i.hash) && inners.get(i.hash)?.payload?.kind === 'checkpoint',
  );
  const authors = new Map(items.map((i) => [i.link.authorDeviceId, userOf(i.ctx.author)]));
  const tip = [...replay.history.values()].at(-1);
  const members = new Set(tip?.state.members.keys() ?? [...authors.values()].map(C.memberKey));
  const revocations = new Set(
    [...authors.keys()].filter((id) => isRevokedAbove(id, Number.MAX_SAFE_INTEGER)),
  );
  return assessHeldSpace(
    { spaceId: input.spaceId, held: entries, conflicts },
    checkpoints.map((item) => item.link),
    { authors, members },
    revocations,
    input.fullResync,
  );
}

function itemWarnings(spaceId: string, draft: L.SpaceData, tip: number, judged: Judged[]) {
  const warnings: ClientWarning[] = [];
  const rejected = [...draft.rejected.values()];
  if (rejected.length > 0) {
    const recordIds = [...new Set(rejected.flatMap((r) => r.recordId ?? []))];
    const reasons = [...new Set(rejected.map((r) => r.reason))];
    warnings.push({ code: 'W3', spaceId, count: rejected.length, recordIds, reasons });
  }
  for (const [recordId, { record, state }] of draft.winners) {
    if (state !== 'newer_format') continue;
    const staleCopyShown = judged.some(
      (j) => j.row.entry.recordId === recordId && j.outcome.status === 'verified',
    );
    const badgeOnly = record.epoch <= tip;
    warnings.push({ code: 'W23', spaceId, recordId, badgeOnly, staleCopyShown });
  }
  return warnings;
}

// One space, one commit: everything is verified first, then written only if the mirror is unchanged.
export async function applyEntries(input: ApplyInput): Promise<ApplyResult> {
  const { spaceId, cursor } = Input.parse(input);
  const before = await input.store.read(spaceId);
  const rejected = new Map(before.rejected);
  const raws = [...collect(input, before), ...incoming(input, rejected)];
  const { items, unjudged, revoked } = await authenticate(input, raws, rejected);

  const { conflicts } = indexLinks(
    spaceId,
    items.map((item) => item.link),
  );
  const offenders = new Set(conflicts.map((c) => C.keyringHeadOf(c.offending).hash));
  const trusted = items.filter((item) => !offenders.has(item.hash));
  const { replay, isRevokedAbove } = replayOf(input, before, trusted);

  const accounted = trusted.map((item) => ({ link: item.link, stub: !isRow(item) }));
  const inflated = new Set(
    C.inflatedVersions(accounted, replay.floors).map((v) => at(v.recordId, v.version)),
  );
  // Held copies that cannot be re-checked right now were authenticated when they arrived.
  const unchecked = unjudged.filter((raw) => !revoked.has(signedKey(raw.entry)));
  const present = new Set([
    ...trusted
      .map((i) => at(i.link.recordId, i.link.version))
      .filter((version) => !inflated.has(version)),
    ...unchecked.map(({ entry }) => at(entry.recordId, entry.version)),
  ]);
  const chained = ({ link }: Row) =>
    link.version === 1 ||
    present.has(at(link.recordId, link.version - 1)) ||
    link.devSeq <= (replay.floors[link.authorDeviceId] ?? 0);

  const draft: L.SpaceData = {
    ...before,
    winners: new Map(before.winners),
    versions: new Map(before.versions),
    appliedHeads: replay.pins,
    rejected,
    evidence: [],
    deferred: [],
  };
  for (const { entry, source } of unjudged)
    if (source === 'winner' && revoked.has(signedKey(entry))) draft.winners.delete(entry.recordId);
  const rows = items.filter(isRow).filter((row) => row.seq !== null);
  // Without a published state nothing is judged: held copies stay, new ones wait.
  const published = replay.status === 'published';
  const { all, winners, judged } = published
    ? decide(input, before, draft, replay, rows, offenders, chained, revoked)
    : {
        judged: new Map<string, VerifiedCopy[]>(),
        all: [] as Judged[],
        winners: new Map<string, Judged>(),
      };
  const deferred = new Set(
    published
      ? all
          .filter(({ row, outcome }) => {
            if (outcome.status === 'deferred') return true;
            if (outcome.status !== 'pending_key' && outcome.status !== 'hidden') return false;
            const winner = draft.winners.get(row.entry.recordId);
            return !winner || compareCopies(row.entry, winner.record) > 0;
          })
          .map(({ row }) => row.hash)
      : rows.filter((r) => r.source === 'new' || r.source === 'deferred').map((r) => r.hash),
  );
  if (!published)
    for (const row of rows.filter((r) => offenders.has(r.hash))) {
      deferred.delete(row.hash);
      reject(rejected, row, 'equivocation');
    }
  retain(draft, items, deferred);
  restore(draft, unjudged, revoked);

  const assessment = assess(input, replay, items, all, conflicts, isRevokedAbove);
  const tip = Math.max(-1, ...replay.history.keys());
  const warnings = [
    ...replay.warnings,
    ...assessment.warnings,
    ...itemWarnings(spaceId, draft, tip, all),
  ];
  await input.store.transact(
    spaceId,
    (space) => {
      const { winners, versions, appliedHeads, evidence } = draft;
      Object.assign(space, { winners, versions, appliedHeads, evidence });
      Object.assign(space, { deferred: draft.deferred, rejected, cursor: cursor ?? space.cursor });
    },
    before.revision,
  );
  const changes = changesOf(before, draft, winners);
  return { replay, incomplete: assessment.incomplete, changes, judged, warnings };
}
