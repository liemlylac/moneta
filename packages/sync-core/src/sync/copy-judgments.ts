import * as C from '@moneta/crypto';
import type { AuthorContext } from '../local/authorship.js';
import { refusedWinner } from '../local/local-store.js';
import type * as L from '../local/local-store.js';
import { chooseWinner } from '../local/ordering.js';
import type { readPayload } from './payload.js';

type Verified = Extract<ReturnType<typeof readPayload>, { status: 'verified' }>;
export type Source = 'winner' | 'queue' | 'evidence' | 'deferred' | 'new';
export type Raw = {
  entry: C.RecordEnvelope | C.StubEnvelope;
  source: Source;
  seq: number | null;
  receivedAt: number;
  updatedAt: number | null;
  deletedAt: number | null;
};
export type Item = Raw & { link: C.ChainLink; ctx: AuthorContext; hash: string };
export type Row = Item & { entry: C.RecordEnvelope };
export type Outcome =
  | { status: 'rejected'; reason: string }
  | { status: 'deferred' }
  | { status: L.HeldState; checked: boolean; read?: Verified };
export type Judged = { row: Row; outcome: Outcome; inner?: Verified['inner'] };
const COMPLETE = new Set<string>(['verified', 'newer_format']);
export const recordHashOf = (record: C.RecordEnvelope) =>
  C.keyringHeadOf(C.chainLinkOf(record)).hash;
const stored = (row: Row, state: L.HeldState, held?: L.StoredRecord): L.StoredRecord => ({
  record: row.entry,
  seq: row.seq,
  state,
  dirty: held?.dirty ?? false,
  updatedAt: row.updatedAt,
  deletedAt: row.deletedAt,
  receivedAt: row.receivedAt,
});

// Picks the winner of one record; `copies` are its accepted copies, the LWW maximum first.
export function settle(
  before: L.SpaceData,
  draft: L.SpaceData,
  recordId: string,
  copies: readonly Judged[],
  refused: ReadonlySet<string>,
) {
  const complete = copies.find((c) => COMPLETE.has(c.outcome.status));
  const pick = complete ?? copies[0];
  if (!pick || !('checked' in pick.outcome)) return undefined;
  const { row, outcome } = pick;
  const held = draft.winners.get(recordId);
  const guard = draft.versions.get(recordId);
  const { spaceId, version, authorDeviceId } = row.entry;
  let choice = chooseWinner(row.entry, guard && { spaceId, recordId, ...guard });
  if (choice === 'older' || choice === 'losing') {
    if (held || !complete || !outcome.checked || !refusedWinner(before, draft, recordId, refused))
      return undefined;
    choice = 'wins';
  }
  // A purged deletion replayed to us is not brought back.
  if (choice === 'equal' && !held && outcome.read?.inner.deleted) return undefined;
  // An unserved copy is not judged, so it is kept here against an equal one.
  if (choice === 'equal' && held?.seq === null && recordHashOf(held.record) !== row.hash)
    return undefined;
  const same = row.source === 'winner' ? held : undefined;
  draft.winners.set(recordId, stored(row, outcome.status, same));
  if (complete && outcome.checked && choice === 'wins')
    draft.versions.set(recordId, { version, authorDeviceId });
  return pick;
}

export type VerifiedCopy = {
  record: C.RecordEnvelope;
  author: C.UserRef;
  inner: Verified['inner'];
  seq: number;
  updatedAt: number | null;
};

// Use the final outcome, never the preliminary plaintext or a retained winner's state.
export function verifiedCopies(copies: readonly Judged[]): VerifiedCopy[] {
  return copies.flatMap(({ row, outcome }) => {
    if (outcome.status !== 'verified' || !outcome.read || row.seq === null) return [];
    const { userId, serverName } = row.ctx.author;
    return [
      {
        record: row.entry,
        author: { userId, serverName },
        inner: outcome.read.inner,
        seq: row.seq,
        updatedAt: row.updatedAt,
      },
    ];
  });
}
