import { stubOf } from '@moneta/crypto';
import { ErrorCode, PushRecord, type PushOutcome } from '@moneta/protocol';
import type { Envelope, RecordStub } from '@moneta/schema';
import { z } from 'zod';
import { NotFoundError, UnavailableError } from '../errors.js';
import type { SpaceId } from '../keys.js';
import type { OutboxWriter } from '../ports/outbox.js';
import type { RecordCommitItem, RecordEntry, Records } from '../ports/records.js';
import type { CommitStep, Space } from '../ports/spaces.js';
import { acceptsEpoch, memberEvents, transitionSchema } from './spaces.js';

type CopyId = Pick<Envelope, 'recordId' | 'version' | 'authorDeviceId'>;

type Refusal = CopyId &
  Pick<Envelope, 'spaceId'> & {
    reason: string;
    createdAt: string;
  };

type Partition = {
  head: number;
  entries: Map<number, RecordEntry>;
  ordered: number[];
  copies: Map<string, number>;
  devices: Set<string>;
  rows: Map<string, Envelope>;
  stubs: Map<string, Set<number>>;
  refusals: Map<string, Refusal>;
  immutable: Set<string>;
};

const pushEnvelope = PushRecord.omit({ deleted: true });
const itemSchema = z.discriminatedUnion('store', [
  z.strictObject({
    envelope: pushEnvelope,
    deleted: z.boolean(),
    store: z.literal('normal'),
    immutable: z.boolean().optional(),
  }),
  z.strictObject({
    envelope: pushEnvelope,
    deleted: z.boolean(),
    store: z.literal('stub_only'),
    reason: ErrorCode,
  }),
]);
const counter = z.int().min(0);
const copyKey = ({ recordId, version, authorDeviceId }: CopyId) =>
  `${recordId}:${String(version)}:${version === 1 ? '' : authorDeviceId}`;
const refusalKey = ({ recordId, version, authorDeviceId }: CopyId) =>
  `${recordId}:${String(version)}:${authorDeviceId}`;
const deviceKey = ({ authorDeviceId, devSeq }: Pick<Envelope, 'authorDeviceId' | 'devSeq'>) =>
  `${authorDeviceId}:${String(devSeq)}`;

function newPartition(): Partition {
  return {
    head: 0,
    entries: new Map(),
    ordered: [],
    copies: new Map(),
    devices: new Set(),
    rows: new Map(),
    stubs: new Map(),
    refusals: new Map(),
    immutable: new Set(),
  };
}

function makeStub(row: Envelope, supersededAt: string): RecordStub {
  const { ciphertext, updatedAt: _updatedAt, deletedAt: _deletedAt, ...header } = row;
  const { ciphertextHash } = stubOf({
    ...header,
    nonce: Buffer.from(header.nonce, 'base64url'),
    prevHash: Buffer.from(header.prevHash, 'base64url'),
    signature: Buffer.from(header.signature, 'base64url'),
    ciphertext: Buffer.from(ciphertext, 'base64url'),
  });
  return {
    ...header,
    ciphertextHash: Buffer.from(ciphertextHash).toString('base64url'),
    supersededAt,
  };
}

function wins(row: Envelope, current: Envelope): boolean {
  return (
    row.version > current.version ||
    (row.version === current.version && row.authorDeviceId < current.authorDeviceId)
  );
}

function plan(partition: Partition, items: readonly RecordCommitItem[], now: string) {
  let head = partition.head;
  let retries = 0;
  const entries = new Map<number, RecordEntry>();
  const copies = new Map<string, number>();
  const devices = new Set<string>();
  const rows = new Map<string, Envelope>();
  const refusals = new Map<string, Refusal>();
  const immutable = new Set<string>();
  const choices = items.map(({ envelope, deleted, ...policy }) => {
    const { spaceId, recordId, version, authorDeviceId } = envelope;
    const key = copyKey(envelope);
    const seq = copies.get(key) ?? partition.copies.get(key);
    const stored = seq === undefined ? undefined : (entries.get(seq) ?? partition.entries.get(seq));
    if (stored?.authorDeviceId === authorDeviceId && stored.nonce === envelope.nonce) {
      if (partition.entries.has(stored.seq)) retries += 1;
      return { recordId, seq: stored.seq };
    }
    const device = deviceKey(envelope);
    if (
      stored ||
      devices.has(device) ||
      partition.devices.has(device) ||
      (version > 1 && (immutable.has(recordId) || partition.immutable.has(recordId)))
    ) {
      return { recordId };
    }

    const row: Envelope = {
      ...envelope,
      seq: counter.parse(head + 1),
      updatedAt: now,
      deletedAt: deleted ? now : null,
    };
    head = row.seq;
    copies.set(key, head);
    devices.add(device);
    const current = rows.get(recordId) ?? partition.rows.get(recordId);
    if (policy.store === 'stub_only') {
      refusals.set(refusalKey(envelope), {
        spaceId,
        recordId,
        version,
        authorDeviceId,
        reason: policy.reason,
        createdAt: now,
      });
      entries.set(head, makeStub(row, now));
    } else {
      if (policy.immutable) immutable.add(recordId);
      if (!current || wins(row, current)) {
        if (current) entries.set(current.seq, makeStub(current, now));
        rows.set(recordId, row);
        entries.set(head, row);
      } else {
        entries.set(head, makeStub(row, now));
      }
    }
    return { recordId, seq: head };
  });
  const conflicts = choices.some(({ seq }) => seq === undefined);
  const results = (publish: boolean) =>
    choices.map(({ recordId, seq }): z.infer<typeof PushOutcome> => {
      const entry =
        seq === undefined
          ? undefined
          : ((publish ? entries.get(seq) : undefined) ?? partition.entries.get(seq));
      if (!entry) return { recordId, outcome: 'refused', reason: 'conflict' };
      const key = refusalKey(entry);
      const refusal = (publish ? refusals.get(key) : undefined) ?? partition.refusals.get(key);
      if (refusal)
        return { recordId, seq: entry.seq, outcome: 'refused_stub', reason: refusal.reason };
      return { recordId, seq: entry.seq, outcome: 'ciphertextHash' in entry ? 'stub' : 'row' };
    });
  return { head, entries, copies, devices, rows, refusals, immutable, results, conflicts, retries };
}

function apply(partition: Partition, batch: ReturnType<typeof plan>): void {
  for (const [seq, entry] of batch.entries) {
    partition.entries.set(seq, entry);
    if ('ciphertextHash' in entry) {
      const stubs = partition.stubs.get(entry.recordId) ?? new Set<number>();
      stubs.add(seq);
      partition.stubs.set(entry.recordId, stubs);
    }
  }
  for (let seq = partition.head + 1; seq <= batch.head; seq++) partition.ordered.push(seq);
  for (const [key, seq] of batch.copies) partition.copies.set(key, seq);
  for (const key of batch.devices) partition.devices.add(key);
  for (const [id, row] of batch.rows) partition.rows.set(id, row);
  for (const [key, refusal] of batch.refusals) partition.refusals.set(key, refusal);
  for (const id of batch.immutable) partition.immutable.add(id);
  partition.head = batch.head;
}

function lowerBound(ordered: readonly number[], cursor: number): number {
  let low = 0;
  let high = ordered.length;
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if ((ordered[mid] ?? Infinity) < cursor) low = mid + 1;
    else high = mid;
  }
  return low;
}

type Options = {
  states?: Map<SpaceId, Space>;
  outboxWriter?: OutboxWriter;
  onStep?: ((step: CommitStep) => void) | undefined;
};

export function createMemoryRecords({
  states = new Map(),
  outboxWriter,
  onStep,
}: Options = {}): () => Records {
  const partitions = new Map<SpaceId, Partition>();
  return () => ({
    // No await before everything is published: that makes the commit atomic.
    async commit(spaceId, batch) {
      counter.parse(batch.expectedRevision);
      const items = itemSchema
        .array()
        .refine((items) => items.every(({ envelope }) => envelope.spaceId === spaceId))
        .parse(batch.items);
      const existing = states.get(spaceId);
      const partition = partitions.get(spaceId) ?? newPartition();
      const pending = plan(partition, items, new Date().toISOString());
      if (items.length > 0 && pending.retries === items.length) {
        return { status: 'committed', results: pending.results(false) };
      }
      const revision = existing?.revision ?? 0;
      if (revision !== batch.expectedRevision) return { status: 'stale', revision };
      const current: Space | undefined =
        existing ?? (batch.create && { revision: 1, ...batch.create, members: [] });
      if (!current) throw new NotFoundError();
      const transition = batch.transition && transitionSchema.parse(batch.transition);
      // An epoch must never change without its records.
      if (transition) z.int().min(1).parse(items.length);
      const results = pending.results(true);
      const refused = results.some(
        ({ outcome }) => outcome === 'refused' || outcome === 'refused_stub',
      );
      if (
        (transition && (refused || !acceptsEpoch(existing, transition.epoch))) ||
        (batch.requireAll && pending.conflicts) ||
        (!existing && pending.rows.size === 0)
      ) {
        return { status: 'rejected', results: pending.results(false) };
      }
      onStep?.('seq_allocated');
      onStep?.('items_stored');
      const applied = transition && transition.epoch !== existing?.epoch ? transition : undefined;
      const next: Space = applied ? { ...current, ...applied, revision: revision + 1 } : current;
      onStep?.('transition_applied');
      const events = applied ? memberEvents(current.members, applied.members) : [];
      onStep?.('before_outbox');
      const appended = events.map((event) => {
        if (!outboxWriter) throw new UnavailableError('outbox writer missing');
        return outboxWriter.append({ kind: 'space', key: spaceId }, event);
      });
      apply(partition, pending);
      partitions.set(spaceId, partition);
      states.set(spaceId, next);
      await Promise.all(appended);
      return { status: 'committed', results };
    },
    async readRange(spaceId, afterSeq, limit, direction) {
      counter.parse(afterSeq);
      counter.parse(limit);
      const space = partitions.get(spaceId);
      if (!space) return [];
      const asc = direction === 'asc';
      let index = asc
        ? lowerBound(space.ordered, afterSeq + 1)
        : lowerBound(space.ordered, afterSeq) - 1;
      const entries: RecordEntry[] = [];
      while (index >= 0 && index < space.ordered.length && entries.length < limit) {
        const entry = space.entries.get(space.ordered[index] ?? 0);
        if (!entry) throw new Error('missing indexed record entry');
        entries.push({ ...entry });
        index += asc ? 1 : -1;
      }
      return entries;
    },
    async getStubs(spaceId, ids) {
      const space = partitions.get(spaceId);
      const entries: RecordStub[] = [];
      for (const id of new Set(ids)) {
        for (const seq of space?.stubs.get(id) ?? []) {
          const entry = space?.entries.get(seq);
          if (entry && 'ciphertextHash' in entry) entries.push({ ...entry });
        }
      }
      return entries.sort((a, b) => a.seq - b.seq);
    },
    async purgeBefore(spaceId, horizon) {
      z.int().parse(horizon);
      const space = partitions.get(spaceId);
      if (!space) return 0;
      const before = space.ordered.length;
      space.ordered = space.ordered.filter((seq) => {
        const entry = space.entries.get(seq);
        if (!entry) throw new Error('missing indexed record entry');
        const isStub = 'supersededAt' in entry;
        const expiresFrom = isStub ? entry.supersededAt : entry.deletedAt;
        if (expiresFrom === null || Date.parse(expiresFrom) >= horizon) return true;
        space.entries.delete(seq);
        space.copies.delete(copyKey(entry));
        space.devices.delete(deviceKey(entry));
        if (isStub) {
          const stubs = space.stubs.get(entry.recordId);
          stubs?.delete(seq);
          if (stubs?.size === 0) space.stubs.delete(entry.recordId);
          space.refusals.delete(refusalKey(entry));
        } else {
          space.rows.delete(entry.recordId);
        }
        return false;
      });
      return before - space.ordered.length;
    },
  });
}
