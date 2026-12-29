import { memberKey, type RecordEnvelope } from '@moneta/crypto';
import { authenticateEntry } from '../local/authorship.js';
import { readPayload } from './payload.js';
import { KeyringHead } from '@moneta/schema';
import { LocalStoreError, type SpaceData } from '../local/local-store.js';
import { compareCopies } from '../local/ordering.js';
import { applyEntries, type ApplyInput, type ApplyResult } from './apply-records.js';
import { recordHashOf } from './copy-judgments.js';
import * as P from './projection.js';

type Context = Omit<ApplyInput, 'entries' | 'cursor' | 'spaceId' | 'fullResync' | 'serverMembers'>;

async function readOwn(record: RecordEnvelope, input: ApplyInput, replay: ApplyResult['replay']) {
  const epoch = replay.history.get(record.epoch);
  if (
    replay.status !== 'published' ||
    !epoch?.bundle ||
    !input.ownDevices.has(record.authorDeviceId)
  )
    return;
  const candidate = await authenticateEntry(record, {
    held: (id) => input.lookup.held(id),
    fetch: async () => undefined,
  });
  if (candidate.status !== 'authenticated') return;
  const { userId, serverName, umkPub } = candidate.ctx.author;
  const author = { userId, serverName };
  const reading = readPayload(candidate, {
    spaceKind: input.spaceKind,
    keys: epoch.bundle,
    verdict: undefined,
    canWrite: (user) =>
      memberKey(user) === memberKey(input.self) && epoch.state.members.has(memberKey(user)),
    trustedUmks: [umkPub, ...(input.trustedUmks?.(author) ?? [])],
  });
  if (reading.status === 'verified') return { record, author, inner: reading.inner };
}

async function stage(input: ApplyInput, held: SpaceData, { replay, judged }: ApplyResult) {
  const marks = P.marksOf(held);
  const changes: P.VerifiedChange[] = [];
  for (const [recordId, winner] of held.winners) {
    const { record, state } = winner;
    const guard = held.versions.get(recordId);
    const order = guard && compareCopies(record, { spaceId: input.spaceId, recordId, ...guard });
    if (order !== undefined && order < 0) throw new P.ViewError('stale_revision');
    const copies = judged.get(recordId) ?? [];
    if (copies.some((copy) => compareCopies(copy.record, record) > 0))
      throw new P.ViewError('stale_revision');
    if (state !== 'verified') continue;
    if (order !== 0) throw new P.ViewError('stale_revision');
    const equal = copies.find((copy) => compareCopies(copy.record, record) === 0);
    if (equal) {
      if (
        recordHashOf(equal.record) !== recordHashOf(record) ||
        String(equal.record.signature) !== String(record.signature)
      )
        throw new P.ViewError('stale_revision');
      continue;
    }
    // A readable deletion or non-indexed payload is complete even without a view row.
    const own = winner.seq === null ? await readOwn(record, input, replay) : undefined;
    if (own) changes.push(own);
    else marks.pendingGaps.add(recordId);
  }
  const records = new Map(
    P.entriesOf(held, changes, judged).map((entry) => [entry.recordId, entry]),
  );
  return { records, ...marks };
}

// Call on key arrival, reader upgrades and view drift. Resolve keys afresh on each attempt.
export function createRebuilder(views: P.DerivedStore, context: (spaceId: string) => Context) {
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
        const result = await applyEntries(options);
        const held = await store.read(spaceId);
        if (held.revision !== revision) throw new P.ViewError('stale_revision');
        const staged = await stage(options, held, result);
        const { replay } = result;
        const tip = replay.history.get(Math.max(...replay.history.keys()));
        const members = [...(tip?.state.members.values() ?? [])];
        await views.replaceSpace(spaceId, { revision, members, ...staged });
        if ((await store.read(spaceId)).revision !== revision)
          throw new P.ViewError('stale_revision');
        return;
      } catch (error) {
        const conflict =
          (error instanceof P.ViewError && error.code === 'stale_revision') ||
          (error instanceof LocalStoreError && error.code === 'revision_conflict');
        if (conflict && attempt < 3) continue;
        await views.invalidate(spaceId);
        throw error;
      }
    }
  };
}
