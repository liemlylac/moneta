import { AlreadyExistsError, ConflictError } from '../errors.js';
import type { ServerName, SpaceId, UserId } from '../keys.js';
import type { Lookups } from '../ports/lookups.js';
import type {
  Outbox,
  OutboxEntry,
  OutboxEvent,
  OutboxPartition,
  OutboxWriter,
} from '../ports/outbox.js';
import type { ServerMeta } from '../ports/server-meta.js';
import type { CommitStep, Space } from '../ports/spaces.js';
import type { StorageHandle } from '../storage.js';
import { createMemoryDevices } from './devices.js';
import { createMemoryInbox } from './inbox.js';
import { createMemoryKeys } from './keys.js';
import { createMemoryMedia } from './media.js';
import { createMemoryRecords } from './records.js';
import { createMemorySpaces } from './spaces.js';
import { createMemoryUserSpaces } from './user-spaces.js';
import { createMemoryUsers, createUserPartitions } from './users.js';

function assertInteger(name: string, value: number, min: number): void {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RangeError(`${name} must be an integer of at least ${String(min)}`);
  }
}

function createServerMeta(): ServerMeta {
  let storedName: ServerName | undefined;
  const metadata = new Map<string, string>();
  return {
    async getServerName() {
      return storedName;
    },
    async putServerNameIfAbsent(name) {
      return (storedName ??= name);
    },
    async getOrCreate(key, value) {
      const stored = metadata.get(key) ?? value;
      metadata.set(key, stored);
      return stored;
    },
  };
}

function createLookups(): Lookups {
  const rows = new Map<string, { userId: UserId; releasedUntil?: number }>();
  return {
    async insertIfAbsent(kind, value, userId) {
      const key = `${kind}:${value}`;
      const row = rows.get(key);
      if (
        row &&
        (row.releasedUntil === undefined ||
          (row.userId !== userId && row.releasedUntil > Date.now()))
      ) {
        throw new AlreadyExistsError();
      }
      rows.set(key, { userId });
    },
    async get(kind, value) {
      const row = rows.get(`${kind}:${value}`);
      return row?.releasedUntil === undefined ? row?.userId : undefined;
    },
    async delete(...[kind, value, expectedUserId, releasedUntil]) {
      const key = `${kind}:${value}`;
      if (kind === 'username') assertInteger('releasedUntil', releasedUntil, 0);
      const row = rows.get(key);
      if (!row || (row.releasedUntil !== undefined && row.releasedUntil <= Date.now())) return;
      if (row.userId !== expectedUserId) throw new ConflictError();
      if (kind === 'email_hash') rows.delete(key);
      else row.releasedUntil ??= releasedUntil;
    },
  };
}

function createOutbox(onAppend?: () => Promise<void>) {
  type Row = { entry: OutboxEntry; order: number; leasedUntil: number; processedAt?: number };
  type Bucket = { partition: OutboxPartition; nextId: bigint; rows: Map<string, Row> };
  const partitions = new Map<string, Bucket>();
  let appended = 0;
  const isClaimable = (row: Row, now: number) =>
    row.processedAt === undefined && row.leasedUntil <= now;
  const keyOf = ({ kind, key }: OutboxPartition) => `${kind}:${key}`;
  const publish = (partition: OutboxPartition, event: OutboxEvent) => {
    const key = keyOf(partition);
    const bucket = partitions.get(key) ?? {
      partition: { ...partition },
      nextId: 0n,
      rows: new Map<string, Row>(),
    };
    const id = { ...partition, localId: String(++bucket.nextId) };
    bucket.rows.set(id.localId, { entry: { ...event, id }, order: ++appended, leasedUntil: 0 });
    partitions.set(key, bucket);
    return { ...id };
  };
  const outboxWriter: OutboxWriter = {
    async append(partition, event) {
      return publish(partition, structuredClone(event));
    },
  };
  async function stage(partition: OutboxPartition, events: readonly OutboxEvent[]) {
    const staged: OutboxEvent[] = [];
    for (const event of events) {
      await onAppend?.();
      staged.push(structuredClone(event));
    }
    return () => {
      for (const event of staged) publish(partition, event);
    };
  }
  const outbox: Outbox = {
    async listPending(limit) {
      assertInteger('limit', limit, 0);
      const now = Date.now();
      return [...partitions.values()]
        .flatMap(({ partition, rows }) => {
          const oldest = [...rows.values()].find((row) => isClaimable(row, now));
          return oldest ? [{ partition, order: oldest.order }] : [];
        })
        .sort((a, b) => a.order - b.order)
        .slice(0, limit)
        .map(({ partition }) => ({ ...partition }));
    },
    async claim(partition, limit, leaseMs) {
      assertInteger('limit', limit, 0);
      assertInteger('leaseMs', leaseMs, 1);
      const claimed: OutboxEntry[] = [];
      const now = Date.now();
      for (const row of partitions.get(keyOf(partition))?.rows.values() ?? []) {
        if (claimed.length === limit) break;
        if (!isClaimable(row, now)) continue;
        row.leasedUntil = now + leaseMs;
        claimed.push(structuredClone(row.entry));
      }
      return claimed;
    },
    async ack(id) {
      const row = partitions.get(keyOf(id))?.rows.get(id.localId);
      if (row) row.processedAt ??= Date.now();
    },
    async purgeProcessed(partition, olderThan) {
      const rows = partitions.get(keyOf(partition))?.rows;
      let removed = 0;
      for (const [id, row] of rows ?? []) {
        if (row.processedAt !== undefined && row.processedAt < olderThan) {
          rows?.delete(id);
          removed += 1;
        }
      }
      return removed;
    },
  };
  return { outbox, outboxWriter, stage };
}

export function createMemoryStorage(testHooks?: {
  onStep?: (step: CommitStep) => void;
  onAppend?: () => Promise<void>;
}): StorageHandle & { outboxWriter: OutboxWriter } {
  const { outbox, outboxWriter, stage } = createOutbox(testHooks?.onAppend);
  const stageOutbox = (spaceId: SpaceId, events: readonly OutboxEvent[]) =>
    stage({ kind: 'space', key: spaceId }, events);
  const users = createUserPartitions();
  const states = new Map<SpaceId, Space>();
  return {
    storage: {
      serverMeta: createServerMeta(),
      lookups: createLookups(),
      outbox,
      records: createMemoryRecords({ states, stageOutbox, onStep: testHooks?.onStep })(),
      spaces: createMemorySpaces(states),
      users: createMemoryUsers(users),
      devices: createMemoryDevices(users, stage),
      keys: createMemoryKeys(users),
      userSpaces: createMemoryUserSpaces(),
      inbox: createMemoryInbox(),
      media: createMemoryMedia(),
    },
    outboxWriter,
    async close() {},
  };
}
