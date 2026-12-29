import type * as C from '@moneta/crypto';
import * as S from '@moneta/schema';
import { z } from 'zod';
import type { LocalStore, SpaceData, StoredRecord } from '../local/local-store.js';
import { compareCopies } from '../local/ordering.js';
import type { ApplyResult } from './apply-records.js';
import { sentAtWarning, type ClientWarning } from '../local/warnings.js';

const Uint = z.number().int().nonnegative();
const Id = z.uuid();

export const ViewEntry = z.strictObject({
  recordId: Id,
  version: Uint,
  authorDeviceId: Id,
  author: S.UserRef,
  seq: Uint.nullable(), // display order; null until the server stored it
  serverTime: z.number().int().nullable(), // a hint, never a decision
  payload: z.discriminatedUnion('kind', [
    S.TransactionPayload,
    S.MessagePayload,
    S.WalletMetaPayload,
    S.CategoryPayload,
    S.BudgetPayload,
    S.OpeningSnapshotPayload,
  ]),
});
export type ViewEntry = z.infer<typeof ViewEntry>;

export interface Marks {
  newerFormat: Set<string>; // W23: a held older row of these is stale
  pendingGaps: Set<string>; // waiting for a key or for history
}
export interface SpaceView extends Marks {
  revision: number; // behind the mirror's after a lost publish: rebuild
  records: Map<string, ViewEntry>; // by recordId
  members: S.Member[];
}
export interface ViewUpdate extends Marks {
  revision: number;
  put: ViewEntry[];
  remove: string[];
  members?: S.Member[] | undefined; // the applied replay state; absent = unchanged
}

// The port a memory or SQLite adapter implements. Each write is all or nothing.
export interface DerivedStore {
  read(spaceId: string): Promise<SpaceView | undefined>; // undefined: rebuild needed
  replaceSpace(spaceId: string, view: SpaceView): Promise<void>;
  applyVerified(spaceId: string, update: ViewUpdate): Promise<void>;
  invalidate(spaceId: string): Promise<void>;
}

export class ViewError extends Error {
  override readonly name = 'ViewError';
  constructor(readonly code: 'not_built' | 'key_mismatch' | 'stale_revision') {
    super(`derived view: ${code}`);
  }
}

export function checkRevision(held: number | undefined, revision: number): void {
  if (held !== undefined && revision < held) throw new ViewError('stale_revision');
}

export async function readCurrentView(spaceId: string, mirror: LocalStore, views: DerivedStore) {
  const view = await views.read(spaceId);
  return view?.revision === (await mirror.read(spaceId)).revision ? view : undefined;
}

const Members = z.array(S.Member);
const parseView = (view: SpaceView): SpaceView => ({
  revision: Uint.parse(view.revision),
  members: Members.parse(view.members),
  records: new Map(
    [...view.records].map(([id, entry]) => {
      if (id !== entry.recordId) throw new ViewError('key_mismatch');
      return [id, ViewEntry.parse(entry)];
    }),
  ),
  newerFormat: new Set(view.newerFormat),
  pendingGaps: new Set(view.pendingGaps),
});

export class MemoryDerivedStore implements DerivedStore {
  private readonly spaces = new Map<string, SpaceView>();

  async read(spaceId: string): Promise<SpaceView | undefined> {
    return structuredClone(this.spaces.get(spaceId));
  }

  async replaceSpace(spaceId: string, view: SpaceView): Promise<void> {
    checkRevision(this.spaces.get(spaceId)?.revision, view.revision);
    this.spaces.set(spaceId, parseView(view));
  }

  async applyVerified(spaceId: string, update: ViewUpdate): Promise<void> {
    const held = this.spaces.get(spaceId);
    if (!held) throw new ViewError('not_built');
    checkRevision(held.revision, update.revision);
    // Everything is validated before the held view is touched.
    const put = update.put.map((entry) => ViewEntry.parse(entry));
    const members = update.members ? Members.parse(update.members) : held.members;
    const revision = Uint.parse(update.revision);
    const records = new Map(held.records);
    for (const id of update.remove) records.delete(id);
    for (const entry of put) records.set(entry.recordId, entry);
    const newerFormat = new Set(update.newerFormat);
    const pendingGaps = new Set(update.pendingGaps);
    this.spaces.set(spaceId, { revision, records, members, newerFormat, pendingGaps });
  }

  async invalidate(spaceId: string): Promise<void> {
    this.spaces.delete(spaceId);
  }
}

// What `readPayload` verified, for a copy the mirror has committed.
export interface VerifiedChange {
  record: C.RecordEnvelope;
  author: C.UserRef;
  inner: { payload: S.RecordPayload | null; deleted: boolean };
}

const INDEXED = new Set<string>(ViewEntry.shape.payload.options.map((o) => o.shape.kind.value));

type Judgments = ApplyResult['judged'];

// P5-90 orders verified copies highest first. Select before filtering deletions.
export function entriesOf(
  mirror: SpaceData,
  changes: readonly VerifiedChange[],
  judged?: Judgments,
): ViewEntry[] {
  const selected = new Map<string, VerifiedChange>();
  for (const change of changes) {
    const { recordId, signature } = change.record;
    const winner = mirror.winners.get(recordId);
    if (winner?.state === 'verified' && String(winner.record.signature) === String(signature))
      selected.set(recordId, change);
  }
  const entries: ViewEntry[] = [];
  for (const [recordId, winner] of mirror.winners) {
    const copies = judged?.get(recordId);
    const stale = winner.state === 'newer_format' || winner.state === 'pending_key';
    const fallback = stale
      ? copies?.find(({ record }) => compareCopies(record, winner.record) < 0)
      : undefined;
    const copy =
      winner.state === 'verified'
        ? (copies?.find(
            ({ record }) => String(record.signature) === String(winner.record.signature),
          ) ?? selected.get(recordId))
        : fallback;
    if (!copy || copy.inner.deleted || !INDEXED.has(copy.inner.payload?.kind ?? '')) continue;
    const { version, authorDeviceId } = (fallback ?? winner).record;
    const { userId, serverName } = copy.author;
    const { seq, updatedAt } = fallback ?? winner;
    entries.push(
      ViewEntry.parse({
        recordId,
        version,
        authorDeviceId,
        author: { userId, serverName },
        seq,
        serverTime: Number.isSafeInteger(updatedAt) ? updatedAt : null,
        payload: copy.inner.payload,
      }),
    );
  }
  return entries;
}

export function marksOf(mirror: SpaceData): Marks {
  const idsIn = (state: StoredRecord['state']) =>
    [...mirror.winners].flatMap(([id, winner]) => (winner.state === state ? [id] : []));
  return {
    newerFormat: new Set(idsIn('newer_format')),
    pendingGaps: new Set([
      ...idsIn('pending_key'),
      ...mirror.deferred.map((d) => d.record.recordId),
    ]),
  };
}

// spaces.md § Snapshot selection: a hidden winner also removes the older readable copy.
function stillHolds(entry: ViewEntry, winner: StoredRecord | undefined): boolean {
  if (!winner) return false;
  const { version, authorDeviceId } = winner.record;
  const sameCopy = version === entry.version && authorDeviceId === entry.authorDeviceId;
  if (sameCopy) return winner.state === 'verified';
  return winner.state === 'superseded' || winner.state === 'skipped';
}

export interface VerifiedBatch {
  revision: number; // of the mirror commit that produced these changes
  changes: readonly VerifiedChange[];
  judged?: Judgments; // full served evidence; omitted by incremental local writers
  members?: S.Member[] | undefined;
}

// Call after the mirror commit. A failure drops the space's view rather than leave it behind.
export function createProjector(mirror: LocalStore, views: DerivedStore) {
  const tails = new Map<string, Promise<unknown>>();

  async function apply(spaceId: string, { revision, changes, judged, members }: VerifiedBatch) {
    try {
      const view = await views.read(spaceId);
      if (!view) throw new ViewError('not_built');
      checkRevision(view.revision, revision);
      const committed = await mirror.read(spaceId);
      if (judged && committed.revision !== revision) throw new ViewError('stale_revision');
      const remove = [...view.records.values()]
        .filter(
          (entry) =>
            (judged && committed.winners.get(entry.recordId)?.seq !== null) ||
            !stillHolds(entry, committed.winners.get(entry.recordId)),
        )
        .map((entry) => entry.recordId);
      const put = entriesOf(committed, changes, judged);
      const update = { revision, put, remove, members, ...marksOf(committed) };
      await views.applyVerified(spaceId, update);
    } catch (error) {
      if (error instanceof ViewError && error.code === 'stale_revision') throw error;
      await views.invalidate(spaceId);
      throw error;
    }
  }

  // One at a time per space, so an earlier mirror snapshot never lands after a later one.
  return (spaceId: string, batch: VerifiedBatch): Promise<void> => {
    const run = () => apply(spaceId, batch);
    const next = (tails.get(spaceId) ?? Promise.resolve()).then(run, run);
    tails.set(spaceId, next);
    return next;
  };
}

// W13 only badges a message; neither time takes part in ordering or conflicts.
export function timeWarnings(spaceId: string, view: SpaceView): ClientWarning[] {
  return [...view.records.values()].flatMap(({ recordId, serverTime, payload }) => {
    if (payload.kind !== 'message' || serverTime === null) return [];
    const times = { sentAtMs: payload.sentAt, receivedAtMs: serverTime };
    return sentAtWarning({ spaceId, recordId, ...times }) ?? [];
  });
}
