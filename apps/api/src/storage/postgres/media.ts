import type pg from 'pg';
import { AlreadyExistsError, NotFoundError } from '../errors.js';
import { objectId } from '../keys.js';
import type { Media } from '../ports/media.js';
import { assertInteger, query } from './client.js';
import { transaction } from './users.js';

type Stored = { size_bytes: string; created_at: Date; completed_at: Date | null };

export function createMedia(pool: pg.Pool): Media {
  return {
    async reserve(
      user,
      { objectId: id, size, createdAt },
      { maxStorageBytes, maxPendingUploads, periods },
    ) {
      assertInteger('size', size, 1);
      assertInteger('createdAt', createdAt, 0);
      if (maxStorageBytes !== null) assertInteger('maxStorageBytes', maxStorageBytes, 0);
      assertInteger('maxPendingUploads', maxPendingUploads, 0);
      const windows = periods.map(({ periodMs, maxBytes }) => {
        assertInteger('periodMs', periodMs, 1);
        assertInteger('maxBytes', maxBytes, 0);
        return { after: new Date(Math.max(-1, createdAt - periodMs)), maxBytes };
      });
      return transaction(pool, async ({ run }) => {
        // No users row is required. Serialize first inserts too, then read a fresh snapshot.
        await run('select pg_advisory_xact_lock(2, hashtext($1))', [user]);
        const duplicate = await run(
          'select 1 from media where user_id = $1 and object_id = $2 for update',
          [user, id],
        );
        if (duplicate.rowCount) throw new AlreadyExistsError();
        // Keep sums in Postgres numeric precision. Only parameter positions enter the SQL.
        const args: unknown[] = [
          user,
          id,
          size,
          new Date(createdAt),
          maxPendingUploads,
          maxStorageBytes,
        ];
        const checks = windows.map(({ after, maxBytes }) => {
          const end = args.push(after, maxBytes);
          return `and coalesce(sum(size_bytes) filter (where created_at > $${String(end - 1)}), 0) + $3::bigint <= $${String(end)}::bigint`;
        });
        // Retain old IDs for duplicate detection, but lock only rows that can affect a limit.
        const cutoff = windows.reduce((min, w) => Math.min(min, w.after.getTime()), Infinity);
        const recent = windows.length
          ? `or created_at > $${String(args.push(new Date(cutoff)))}`
          : '';
        const result = await run(
          `with reservations as (
             select size_bytes, created_at, completed_at, removed from media
             where user_id = $1 and (not removed ${recent}) for update
           )
           insert into media (user_id, object_id, size_bytes, created_at)
           select $1, $2::uuid, $3::bigint, $4::timestamptz from reservations
           having count(*) filter (where not removed and completed_at is null) < $5
           and ($6::bigint is null or coalesce(sum(size_bytes) filter (where not removed), 0) + $3::bigint <= $6)
           ${checks.join(' ')}`,
          args,
        );
        return result.rowCount ? { status: 'reserved' } : { status: 'quota_exceeded' };
      });
    },
    async complete(user, id, { completedAt, olderThan }) {
      assertInteger('completedAt', completedAt, 0);
      assertInteger('olderThan', olderThan, 0);
      const { rowCount } = await query(
        pool,
        `update media set completed_at = coalesce(completed_at, $3)
         where user_id = $1 and object_id = $2 and not removed
         and (completed_at is not null or created_at >= $4)`,
        [user, id, new Date(completedAt), new Date(olderThan)],
      );
      if (!rowCount) throw new NotFoundError();
    },
    async get(user, id) {
      const {
        rows: [row],
      } = await query<Stored>(
        pool,
        `select size_bytes, created_at, completed_at from media
         where user_id = $1 and object_id = $2 and not removed`,
        [user, id],
      );
      return (
        row && {
          objectId: id,
          uploader: user,
          size: Number(row.size_bytes),
          createdAt: row.created_at.getTime(),
          ...(row.completed_at && { completedAt: row.completed_at.getTime() }),
        }
      );
    },
    async delete(user, id) {
      const { rowCount } = await query(
        pool,
        'update media set removed = true where user_id = $1 and object_id = $2 and not removed',
        [user, id],
      );
      if (!rowCount) throw new NotFoundError();
    },
    async purgeExpired(user, olderThan) {
      assertInteger('olderThan', olderThan, 0);
      const { rows } = await query<{ object_id: string }>(
        pool,
        `update media set removed = true where user_id = $1 and not removed
         and completed_at is null and created_at < $2 returning object_id`,
        [user, new Date(olderThan)],
      );
      return rows.map((row) => objectId(row.object_id));
    },
  };
}
