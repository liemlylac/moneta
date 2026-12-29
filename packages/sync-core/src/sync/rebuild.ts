import { KeyringHead } from '@moneta/schema';
import { LocalStoreError, type SpaceData } from '../local/local-store.js';
import { compareCopies } from '../local/ordering.js';
import { applyEntries, type ApplyInput, type ApplyResult } from './apply-records.js';
import { recordHashOf } from './copy-judgments.js';
import { entriesOf, marksOf, ViewError, type DerivedStore } from './projection.js';

type Context = Omit<ApplyInput, 'entries' | 'cursor' | 'spaceId' | 'fullResync' | 'serverMembers'>;

function checkCopies(spaceId: string, held: SpaceData, judged: ApplyResult['judged']) {
  for (const [recordId, copies] of judged) {
    const winner = held.winners.get(recordId);
    if (!winner) continue; // Includes purged tombstones. entriesOf only visits winners.
    const { record, state } = winner;
    const guard = held.versions.get(recordId);
    const order = guard && compareCopies(record, { spaceId, recordId, ...guard });
    // An unchecked future epoch may be ahead of its guard. Never show a rollback.
    if (order !== undefined && order < 0) throw new ViewError('stale_revision');
    for (const copy of copies) {
      const rank = compareCopies(copy.record, record);
      if (rank > 0) throw new ViewError('stale_revision');
    }
    if (
      state === 'verified' &&
      (order !== 0 ||
        !copies.some(
          (c) =>
            recordHashOf(c.record) === recordHashOf(record) &&
            String(c.record.signature) === String(record.signature),
        ))
    )
      throw new ViewError('stale_revision');
  }
}

// Call on key arrival, reader upgrades and view drift. Resolve keys afresh on each attempt.
export function createRebuilder(views: DerivedStore, context: (spaceId: string) => Context) {
  return async function rebuildDerived(spaceId: string): Promise<void> {
    KeyringHead.shape.recordId.parse(spaceId);
    for (let attempt = 1; ; attempt++) {
      try {
        // A caller may reuse its pull options. Never import a page cursor or server hints.
        const options: ApplyInput = {
          ...context(spaceId),
          spaceId,
          entries: [],
          fullResync: false,
        };
        delete options.cursor;
        delete options.serverMembers;
        const { store } = options;
        const revision = (await store.read(spaceId)).revision + 1;
        const { replay, judged } = await applyEntries(options);
        const held = await store.read(spaceId);
        if (held.revision !== revision) throw new ViewError('stale_revision');
        checkCopies(spaceId, held, judged);
        const tip = replay.history.get(Math.max(...replay.history.keys()));
        const members = [...(tip?.state.members.values() ?? [])];
        const records = new Map(
          entriesOf(held, [], judged).map((entry) => [entry.recordId, entry]),
        );
        await views.replaceSpace(spaceId, { revision, members, records, ...marksOf(held) });
        if ((await store.read(spaceId)).revision !== revision)
          throw new ViewError('stale_revision');
        return;
      } catch (error) {
        const conflict =
          (error instanceof ViewError && error.code === 'stale_revision') ||
          (error instanceof LocalStoreError && error.code === 'revision_conflict');
        if (conflict && attempt < 3) continue;
        await views.invalidate(spaceId);
        throw error;
      }
    }
  };
}
