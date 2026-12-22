import { AlreadyExistsError, ConflictError } from '../errors.js';
import type { ServerName, UserId } from '../keys.js';
import type { Lookups } from '../ports/lookups.js';
import type { Outbox, OutboxEntry, OutboxPartition, OutboxWriter } from '../ports/outbox.js';
import type { ServerMeta } from '../ports/server-meta.js';
import type { StorageHandle } from '../storage.js';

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
      const row = rows.get(key);
      if (!row) return;
      if (row.userId !== expectedUserId) throw new ConflictError();
      if (kind === 'email_hash') rows.delete(key);
      else {
        if (!Number.isSafeInteger(releasedUntil) || releasedUntil < 0) throw new ConflictError();
        row.releasedUntil ??= releasedUntil;
      }
    },
  };
}

function createOutbox() {
  type Row = { entry: OutboxEntry; leasedUntil: number; processedAt?: number };
  const partitions = new Map<string, { nextId: bigint; rows: Map<string, Row> }>();
  const keyOf = ({ kind, key }: OutboxPartition) => `${kind}:${key}`;
  const outboxWriter: OutboxWriter = {
    async append(partition, event) {
      const key = keyOf(partition);
      const bucket = partitions.get(key) ?? { nextId: 0n, rows: new Map<string, Row>() };
      const copy = structuredClone(event);
      const id = { ...partition, localId: String(++bucket.nextId) };
      bucket.rows.set(id.localId, { entry: { ...copy, id }, leasedUntil: 0 });
      partitions.set(key, bucket);
      return { ...id };
    },
  };
  const outbox: Outbox = {
    async claim(partition, limit, leaseMs) {
      if (
        !Number.isSafeInteger(limit) ||
        limit < 0 ||
        !Number.isSafeInteger(leaseMs) ||
        leaseMs < 1
      ) {
        throw new ConflictError();
      }
      const claimed: OutboxEntry[] = [];
      const now = Date.now();
      for (const row of partitions.get(keyOf(partition))?.rows.values() ?? []) {
        if (claimed.length === limit) break;
        if (row.processedAt !== undefined || row.leasedUntil > now) continue;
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
      if (!rows) return;
      for (const [id, row] of rows) {
        if (row.processedAt !== undefined && row.processedAt < olderThan) rows.delete(id);
      }
    },
  };
  return { outbox, outboxWriter };
}

export function createMemoryStorage(): StorageHandle & { outboxWriter: OutboxWriter } {
  const { outbox, outboxWriter } = createOutbox();
  return {
    storage: { serverMeta: createServerMeta(), lookups: createLookups(), outbox },
    outboxWriter,
    async close() {},
  };
}
