import * as C from '@moneta/crypto';
import { toBase64url } from '@moneta/schema';
import type { Counters, KeyringHead, RecordEnvelope } from '@moneta/crypto';
import type { StubEnvelope, StubRef } from '@moneta/crypto';

// Only signed, encrypted and public sync metadata: no keys, payloads or derived state.
export type HeldState =
  'verified' | 'pending_key' | 'hidden' | 'newer_format' | 'superseded' | 'skipped';
export interface StoredRecord {
  record: RecordEnvelope;
  seq: number | null; // null until the server stored it
  state: HeldState;
  dirty: boolean;
  updatedAt: number | null; // server hints
  deletedAt: number | null;
  receivedAt: number;
}

// Stubs and replaced verified copies. Distinct copies are all kept (equivocation evidence).
export type Evidence = { updatedAt?: number; seq: number; receivedAt: number } & (
  { kind: 'record'; record: RecordEnvelope } | { kind: 'stub'; stub: StubEnvelope }
);

// Ids are null when the server's entry had none that parse.
export interface Rejection {
  seq: number | null;
  recordId: string | null;
  authorDeviceId: string | null;
  reason: string; // an error code, never server text
  receivedAt: number;
}

export interface QueuedCopy {
  record: RecordEnvelope;
  deleted: boolean;
  batchId: string | null;
  queuedAt: number;
  attempts: number;
  notBefore: number;
  redoneAt: number[];
  // A server claim, kept apart from served evidence.
  receipt: { outcome: string; seq: number | null; reason: string | null } | null;
}

// Held back until the predecessor or history it needs arrives.
export interface Deferred {
  updatedAt?: number;
  record: RecordEnvelope;
  seq: number;
  receivedAt: number;
}

export interface SpaceData {
  revision: number; // +1 per commit, set by the store
  cursor: number;
  syncedAt: number | null; // local clock
  winners: Map<string, StoredRecord>; // by recordId
  evidence: Evidence[];
  deferred: Deferred[];
  versions: Map<string, { version: number; authorDeviceId: string }>; // by recordId
  rejected: Map<string, Rejection>; // by a local key
  appliedHeads: Map<number, KeyringHead>; // by epoch
  counters: Map<string, Counters>; // by deviceId
  queue: QueuedCopy[];
  badges: StubRef[];
}

export type Change = { spaceId: string; revision: number };
export interface LocalStore {
  read(spaceId: string): Promise<SpaceData>;
  // Atomic per space. `fn` is synchronous: verify and sign outside, then pass `expectedRevision`.
  transact<T>(spaceId: string, fn: (draft: SpaceData) => T, expectedRevision?: number): Promise<T>;
  // Called after a commit. A projection compares its stored revision to find drift after a crash.
  subscribe(listener: (change: Change) => void): () => void;
}

export class LocalStoreError extends Error {
  override readonly name = 'LocalStoreError';
  constructor(readonly code: string) {
    super(`local store: ${code}`);
  }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODE = /^[a-z][a-z0-9_]{0,63}$/;
export function assertSpaceId(spaceId: string): void {
  if (!UUID.test(spaceId)) throw new LocalStoreError('invalid_space');
}

export const emptySpace = (): SpaceData => ({
  revision: 0,
  cursor: 0,
  syncedAt: null,
  winners: new Map(),
  evidence: [],
  deferred: [],
  versions: new Map(),
  rejected: new Map(),
  appliedHeads: new Map(),
  counters: new Map(),
  queue: [],
  badges: [],
});
const count = (n: number | null) => n === null || (Number.isSafeInteger(n) && n >= 0);
const optionalId = (id: string | null) => id === null || UUID.test(id);
const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);
// Names one signed copy. The content hash keeps a tampered copy apart from the genuine one.
export function signedKey(entry: C.RecordEnvelope | C.StubEnvelope): string {
  const named = `${entry.recordId}/${String(entry.version)}/${toBase64url(entry.signature)}`;
  try {
    const link = 'ciphertext' in entry ? C.chainLinkOf(entry) : entry;
    return `${named}/${C.keyringHeadOf(link).hash}`;
  } catch (error) {
    if (error instanceof C.RecordError) return named;
    throw error;
  }
}

function namesCopy(space: SpaceData, id: string, record = space.winners.get(id)?.record) {
  const guard = space.versions.get(id);

  return record &&
    guard &&
    guard.version === record.version &&
    guard.authorDeviceId === record.authorDeviceId
    ? record
    : undefined;
}

export function refusedWinner(
  before: SpaceData,
  after: SpaceData,
  id: string,
  current?: ReadonlySet<string>,
) {
  const refused = (record: C.RecordEnvelope) => {
    const key = signedKey(record);
    if (current && !current.has(key)) return false;
    const refusal = after.rejected.get(key);
    return (
      refusal?.recordId === id &&
      refusal.authorDeviceId === record.authorDeviceId &&
      (refusal.reason === 'revoked_device' ||
        refusal.reason === 'bad_payload' ||
        refusal.reason === 'no_write_rights')
    );
  };
  const winner = namesCopy(before, id);
  if (before.winners.has(id)) return !!winner && refused(winner);
  return before.evidence.some(
    (e) =>
      e.kind === 'record' &&
      e.record.recordId === id &&
      namesCopy(before, id, e.record) &&
      refused(e.record),
  );
}

// Every adapter runs this before committing.
export function checkCommit(spaceId: string, before: SpaceData, after: SpaceData): void {
  const copies = [
    ...[...after.winners.values()].map((w) => w.record),
    ...after.evidence.map((e) => (e.kind === 'stub' ? e.stub : e.record)),
    ...after.queue.map((q) => q.record),
    ...after.deferred.map((d) => d.record),
  ];
  if (copies.some((c) => c.spaceId !== spaceId)) throw new LocalStoreError('foreign_space');

  const wellFormed =
    count(after.cursor) &&
    count(after.syncedAt) &&
    [...after.winners].every(([id, w]) => id === w.record.recordId && count(w.seq)) &&
    after.deferred.every((d) => count(d.seq)) &&
    [...after.versions.values()].every((v) => count(v.version)) &&
    [...after.counters.values()].every((c) => count(c.devSeq)) &&
    [...after.appliedHeads.values()].every((h) => count(h.version)) &&
    [...after.rejected.values()].every(
      (r) => count(r.seq) && optionalId(r.recordId) && optionalId(r.authorDeviceId),
    ) &&
    [...after.rejected.values()].every((r) => CODE.test(r.reason));
  if (!wellFormed) throw new LocalStoreError('malformed');

  // Only a refused winner can release its own rollback guard.
  const kept =
    [...before.versions].every(
      ([id, held]) =>
        (after.versions.get(id)?.version ?? 0) >= held.version ||
        (namesCopy(after, id) && refusedWinner(before, after, id)),
    ) &&
    [...before.counters].every(([id, held]) => {
      const next = after.counters.get(id);
      if (next === undefined || next.devSeq < held.devSeq) return false;
      return next.devSeq > held.devSeq || sameBytes(next.prevHash, held.prevHash);
    }) &&
    [...before.appliedHeads].every(([epoch, held]) => {
      const next = after.appliedHeads.get(epoch);
      return (
        next?.recordId === held.recordId && next.version === held.version && next.hash === held.hash
      );
    });
  if (!kept) throw new LocalStoreError('guard_regression');
}
