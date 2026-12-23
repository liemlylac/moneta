import type * as C from '@moneta/crypto';
import * as S from '@moneta/schema';
import { z } from 'zod';
import type { LocalStore, SpaceData, StoredRecord } from '../local/local-store.js';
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
    S.BalanceAdjustmentPayload,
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
  constructor(readonly code: 'not_built' | 'key_mismatch') {
    super(`derived view: ${code}`);
  }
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
    this.spaces.set(spaceId, parseView(view));
  }

  async applyVerified(spaceId: string, update: ViewUpdate): Promise<void> {
    const held = this.spaces.get(spaceId);
    if (!held) throw new ViewError('not_built');
    // Everything is validated before the held view is touched.
    const put = update.put.map((entry) => ViewEntry.parse(entry));
    const members = update.members ? Members.parse(update.members) : held.members;
    const revision = Math.max(held.revision, Uint.parse(update.revision));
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

// Changes the mirror no longer holds as its verified winner are dropped.
export function entriesOf(mirror: SpaceData, changes: readonly VerifiedChange[]): ViewEntry[] {
  return changes.flatMap(({ record, author, inner }) => {
    const winner = mirror.winners.get(record.recordId);
    if (winner?.state !== 'verified') return [];
    if (String(winner.record.signature) !== String(record.signature)) return [];
    // Deletions and kinds that no view holds have no entry.
    if (!INDEXED.has(inner.payload?.kind ?? '')) return [];
    const { recordId, version, authorDeviceId } = winner.record;
    const serverTime = Number.isSafeInteger(winner.updatedAt) ? winner.updatedAt : null;
    const { userId, serverName } = author;
    const entry = ViewEntry.parse({
      ...{ recordId, version, authorDeviceId, author: { userId, serverName } },
      ...{ seq: winner.seq, serverTime, payload: inner.payload },
    });
    return [entry];
  });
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

// An entry stays while its copy is the verified winner, or while a newer copy cannot be read
// (spaces.md D18: hidden edits are invisible; W23: the older row is stale).
function stillHolds(entry: ViewEntry, winner: StoredRecord | undefined): boolean {
  if (!winner) return false;
  const { version, authorDeviceId } = winner.record;
  const sameCopy = version === entry.version && authorDeviceId === entry.authorDeviceId;
  return sameCopy === (winner.state === 'verified');
}

export interface VerifiedBatch {
  revision: number; // of the mirror commit that produced these changes
  changes: readonly VerifiedChange[];
  members?: S.Member[] | undefined;
}

// Call after the mirror commit. A failure drops the space's view rather than leave it behind.
export function createProjector(mirror: LocalStore, views: DerivedStore) {
  const tails = new Map<string, Promise<unknown>>();

  async function apply(spaceId: string, { revision, changes, members }: VerifiedBatch) {
    try {
      const view = await views.read(spaceId);
      if (!view) throw new ViewError('not_built');
      const committed = await mirror.read(spaceId);
      const remove = [...view.records.values()]
        .filter((entry) => !stillHolds(entry, committed.winners.get(entry.recordId)))
        .map((entry) => entry.recordId);
      const put = entriesOf(committed, changes);
      const update = { revision, put, remove, members, ...marksOf(committed) };
      await views.applyVerified(spaceId, update);
    } catch (error) {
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
