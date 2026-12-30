import { uuidv7 } from '@moneta/schema';
import { z } from 'zod';
import { spaceId, userId } from '../keys.js';
import type {
  Outbox,
  OutboxEvent,
  OutboxId,
  OutboxPartition,
  OutboxWriter,
} from '../ports/outbox.js';
import { assertInteger, query, type Queryable } from './client.js';
import { isRetryable, toStorageError } from './errors.js';

const tables = {
  space: { table: 'space_outbox', partition: 'space_id' },
  user: { table: 'user_outbox', partition: 'user_id' },
};

const localId = z.uuid();
const pending = (now: string) =>
  `processed_at is null and (leased_until is null or leased_until <= ${now})`;

// Entry ids are UUIDv7, so their order is the order of appending.
const listPendingStatement = `select kind, key from (
    select 'space' as kind, space_id::text as key, min(local_id::text) as oldest
    from space_outbox where ${pending('$1')} group by space_id
    union all
    select 'user' as kind, user_id as key, min(local_id::text) as oldest
    from user_outbox where ${pending('$1')} group by user_id
  ) partitions order by oldest limit $2`;

/** Give it the transaction of the authoritative write. */
export function createOutboxWriter(db: Queryable, retryTransaction = false): OutboxWriter {
  return {
    async append(partition, event) {
      const id: OutboxId = { ...partition, localId: uuidv7() };
      const { table, partition: column } = tables[partition.kind];
      // pg would send an array payload as a Postgres array.
      const values = [partition.key, id.localId, event.kind, JSON.stringify(event.payload)];
      try {
        await db.query(
          `insert into ${table} (${column}, local_id, kind, payload) values ($1, $2, $3, $4)`,
          values,
        );
      } catch (error) {
        if (retryTransaction && isRetryable(error)) throw error;
        throw toStorageError(error);
      }
      return id;
    },
  };
}

export function createOutbox(db: Queryable): Outbox {
  return {
    async listPending(limit) {
      assertInteger('limit', limit, 0);
      const { rows } = await query<{ kind: OutboxPartition['kind']; key: string }>(
        db,
        listPendingStatement,
        [new Date(), limit],
      );
      return rows.map(({ kind, key }) =>
        kind === 'space' ? { kind, key: spaceId(key) } : { kind, key: userId(key) },
      );
    },
    async claim(partition, limit, leaseMs) {
      assertInteger('limit', limit, 0);
      assertInteger('leaseMs', leaseMs, 1);
      const { table, partition: column } = tables[partition.kind];
      const now = Date.now();
      const { rows } = await query<OutboxEvent & { local_id: string }>(
        db,
        `with picked as materialized (
           select local_id from ${table} where ${column} = $1 and ${pending('$3')}
           order by local_id limit $2 for update skip locked
         )
         update ${table} as entry set leased_until = $4 from picked
         where entry.${column} = $1 and entry.local_id = picked.local_id
         returning entry.local_id, entry.kind, entry.payload`,
        [partition.key, limit, new Date(now), new Date(now + leaseMs)],
      );
      return rows
        .sort((a, b) => a.local_id.localeCompare(b.local_id))
        .map(({ local_id, kind, payload }) => ({
          kind,
          payload,
          id: { ...partition, localId: local_id },
        }));
    },
    async ack(id) {
      // An id that is no UUID names no entry, and Postgres would refuse to compare it.
      if (!localId.safeParse(id.localId).success) return;
      const { table, partition: column } = tables[id.kind];
      await query(
        db,
        `update ${table} set processed_at = coalesce(processed_at, $3)
         where ${column} = $1 and local_id = $2`,
        [id.key, id.localId, new Date()],
      );
    },
    async purgeProcessed(partition, olderThan) {
      const { table, partition: column } = tables[partition.kind];
      const { rowCount } = await query(
        db,
        `delete from ${table} where ${column} = $1 and processed_at < $2`,
        [partition.key, new Date(olderThan)],
      );
      return rowCount ?? 0;
    },
  };
}
