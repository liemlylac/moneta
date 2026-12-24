import { chainLinkOf, inflatedVersions, keyringHeadOf, stubsOnTop } from '@moneta/crypto';
import type { DevSeqMap, HeldEntry, StubRef, VersionRef } from '@moneta/crypto';
import { RecordInner } from '@moneta/schema';
import { z } from 'zod';
import type { Evidence, LocalStore, SpaceData, StoredRecord } from '../local/local-store.js';
import type { ClientWarning } from '../local/warnings.js';
import type { assessHeldSpace } from './integrity.js';

const DAY_MS = 86_400_000;
const PENDING_KEY_MS = 7 * DAY_MS;
const REJECTED_MS = 30 * DAY_MS;
const PURGE_MS = 90 * DAY_MS;

const Time = z.int().nonnegative();
const Floors = z.record(z.uuid(), z.int().positive());
const Tombstone = z.strictObject({
  hash: z.string(),
  verifiedAt: Time,
  inner: RecordInner.refine((inner) => inner.deleted),
});

type Assessment = Pick<
  ReturnType<typeof assessHeldSpace>,
  'floors' | 'missing' | 'missingKeyringHeads' | 'badgedStubs' | 'equivocating'
>;

export interface MaintenanceInput {
  spaceId: string;
  // The store revision the assessment and the tombstones were verified over.
  revision: number;
  now: number; // local clock
  assessment: Assessment;
  // Held winners whose signature was verified and whose content says `deleted`.
  tombstones: readonly { hash: string; verifiedAt: number; inner: unknown }[];
  // Records keyring replay or another reader still needs.
  pinnedRecordIds: ReadonlySet<string>;
}

export interface MaintenanceResult {
  fullResyncNeeded: boolean;
  // Absent: nothing is overdue, so the caller resolves an earlier W6.
  w6Warning: ClientWarning | undefined;
  reclaimedRecordIds: string[];
  reclaimedStubCount: number;
  expiredRejectionCount: number;
}

// Server heads and times are deliberately not inputs.
export function needsFullResync(cursor: number, syncedAt: number | null, now: number): boolean {
  return cursor > 0 && (syncedAt === null || now - syncedAt > PURGE_MS);
}

const newestEpoch = (data: SpaceData) => Math.max(-1, ...data.appliedHeads.keys());

function w6Warning(data: SpaceData, spaceId: string, now: number): ClientWarning | undefined {
  const epoch = newestEpoch(data);
  const recordIds = [...data.winners.values()]
    .filter((w) => w.state === 'pending_key' && w.record.epoch < epoch)
    .filter((w) => now - w.receivedAt > PENDING_KEY_MS)
    .map((w) => w.record.recordId);
  if (recordIds.length === 0) return undefined;
  return { code: 'W6', spaceId, count: recordIds.length, recordIds };
}

const linkOf = (e: Evidence) => (e.kind === 'stub' ? e.stub : chainLinkOf(e.record));
const entryOf = (e: Evidence): HeldEntry => ({ link: linkOf(e), stub: e.kind === 'stub' });

const sameCopy = (a: StubRef, b: StubRef) =>
  a.recordId === b.recordId && a.version === b.version && a.authorDeviceId === b.authorDeviceId;
const versionIn = (list: readonly VersionRef[], { version }: VersionRef) =>
  list.some((v) => v.version === version);

interface RecordCopies {
  winner: StoredRecord | undefined;
  evidence: Evidence[];
}

// Removing copies must not turn a later version invalid or lay a new stub on top.
function exposesFault(
  before: HeldEntry[],
  after: HeldEntry[],
  floors: DevSeqMap,
  badged: readonly StubRef[],
): boolean {
  const inflatedBefore = inflatedVersions(before, floors);
  if (inflatedVersions(after, floors).some((v) => !versionIn(inflatedBefore, v))) return true;
  const topsBefore = stubsOnTop(before, floors);
  const newTop = stubsOnTop(after, floors).some((t) => !topsBefore.some((b) => sameCopy(t, b)));
  const kept = new Set(after.map((e) => e.link));
  const removed = before.filter((e) => !kept.has(e.link));
  // A stub on top goes only if the assessment found its author inactive.
  const unbadgedTop = topsBefore.some(
    (top) =>
      !badged.some((b) => sameCopy(top, b)) && removed.some((e) => e.stub && sameCopy(top, e.link)),
  );
  return newTop || unbadgedTop;
}

interface Policy {
  floors: DevSeqMap;
  badged: readonly StubRef[];
  isCovered: (copy: StubRef & { epoch: number }, localTime: number) => boolean;
  isPurgeableTombstone: (winner: StoredRecord) => boolean;
}

function reclaimable({ winner, evidence }: RecordCopies, policy: Policy) {
  const { floors, badged, isCovered } = policy;
  const covered = (e: Evidence) => isCovered(linkOf(e), e.receivedAt);
  const wholeRecord =
    winner !== undefined && policy.isPurgeableTombstone(winner) && evidence.every(covered);
  const removed = new Set(
    wholeRecord ? evidence : evidence.filter((e) => e.kind === 'stub' && covered(e)),
  );

  const row: HeldEntry[] = winner ? [{ link: chainLinkOf(winner.record), stub: false }] : [];
  const entries = evidence.map((e) => [e, entryOf(e)] as const);
  const before = [...row, ...entries.map(([, entry]) => entry)];
  const after = [
    ...(wholeRecord ? [] : row),
    ...entries.filter(([e]) => !removed.has(e)).map(([, entry]) => entry),
  ];
  if (exposesFault(before, after, floors, badged)) return undefined;
  return { wholeRecord, removed };
}

function reclaim(draft: SpaceData, policy: Policy, keptRecordIds: ReadonlySet<string>) {
  const records = new Map<string, RecordCopies>();
  for (const [recordId, winner] of draft.winners) records.set(recordId, { winner, evidence: [] });
  for (const evidence of draft.evidence) {
    const { recordId } = evidence.kind === 'stub' ? evidence.stub : evidence.record;
    const copies = records.get(recordId) ?? { winner: undefined, evidence: [] };
    records.set(recordId, copies);
    copies.evidence.push(evidence);
  }

  const gone = new Set<Evidence>();
  const reclaimedRecordIds: string[] = [];
  for (const [recordId, copies] of records) {
    if (keptRecordIds.has(recordId)) continue;
    const plan = reclaimable(copies, policy);
    if (!plan) continue;
    for (const evidence of plan.removed) gone.add(evidence);
    if (plan.wholeRecord && copies.winner) {
      // The rollback guard outlives the row, so an older copy cannot bring the record back.
      const { version, authorDeviceId } = copies.winner.record;
      if ((draft.versions.get(recordId)?.version ?? 0) < version)
        draft.versions.set(recordId, { version, authorDeviceId });
      draft.winners.delete(recordId);
      reclaimedRecordIds.push(recordId);
    }
  }

  let reclaimedStubCount = 0;
  for (const evidence of gone) {
    if (evidence.kind !== 'stub') continue;
    reclaimedStubCount += 1;
    const badge = policy.badged.find((b) => sameCopy(b, evidence.stub));
    if (badge && !draft.badges.some((held) => sameCopy(held, badge))) draft.badges.push(badge);
  }
  draft.evidence = draft.evidence.filter((e) => !gone.has(e));
  return { reclaimedRecordIds, reclaimedStubCount };
}

function expireRejected(draft: SpaceData, clock: number): number {
  let expired = 0;
  for (const [key, { receivedAt }] of draft.rejected)
    if (clock - receivedAt > REJECTED_MS) {
      draft.rejected.delete(key);
      expired += 1;
    }
  return expired;
}

// The background task of one space. It is the only path that deletes local evidence.
export async function maintainSpace(
  store: LocalStore,
  input: MaintenanceInput,
): Promise<MaintenanceResult> {
  const { spaceId, assessment, pinnedRecordIds } = input;
  const now = Time.parse(input.now);
  const floors = Floors.parse(assessment.floors);
  const tombstones = new Map(
    z
      .array(Tombstone)
      .parse(input.tombstones)
      .map((t) => [t.hash, t.verifiedAt]),
  );
  const equivocating = new Set(assessment.equivocating);
  // A deleted record's `seen` or `keyringHead` may be the only trace of something withheld.
  const hasOpenGap = assessment.missing.length > 0 || assessment.missingKeyringHeads.length > 0;

  return store.transact(
    spaceId,
    (draft) => {
      const fullResyncNeeded = needsFullResync(draft.cursor, draft.syncedAt, now);
      // Age runs only up to the last sync: a clock that jumped since then ages nothing, and
      // after a long absence (or a long jump) nothing is deleted before a full resync.
      const clock = fullResyncNeeded || draft.syncedAt === null ? 0 : Math.min(now, draft.syncedAt);
      const epoch = newestEpoch(draft);
      const isCovered: Policy['isCovered'] = (copy, localTime) =>
        copy.devSeq <= (floors[copy.authorDeviceId] ?? 0) &&
        copy.epoch <= epoch && // a newer epoch may hide a transition
        !equivocating.has(copy.authorDeviceId) &&
        clock - localTime > PURGE_MS;
      const isPurgeableTombstone = (winner: StoredRecord) => {
        const verifiedAt = tombstones.get(keyringHeadOf(chainLinkOf(winner.record)).hash);
        return (
          !hasOpenGap &&
          verifiedAt !== undefined &&
          winner.state === 'verified' &&
          winner.seq !== null &&
          !winner.dirty &&
          isCovered(winner.record, Math.max(winner.receivedAt, verifiedAt))
        );
      };
      const unsentOrHeld = [...draft.queue, ...draft.deferred].map((c) => c.record.recordId);
      const reclaimed = reclaim(
        draft,
        { floors, badged: assessment.badgedStubs, isCovered, isPurgeableTombstone },
        new Set([...pinnedRecordIds, ...unsentOrHeld]),
      );
      return {
        fullResyncNeeded,
        w6Warning: w6Warning(draft, spaceId, now),
        ...reclaimed,
        expiredRejectionCount: expireRejected(draft, clock),
      };
    },
    input.revision,
  );
}
