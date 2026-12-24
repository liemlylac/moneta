import pg from 'pg';
import { logEvent } from '../../telemetry/log-event.js';
import { ConflictError, NotFoundError } from '../errors.js';
import { userId as parseUserId, emailHash, type UserId } from '../keys.js';
import type { User, Users } from '../ports/users.js';
import { assertInteger, query, type Queryable } from './client.js';
import { isRetryable, toStorageError } from './errors.js';

export type Run = <Row extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  values?: unknown[],
) => Promise<pg.QueryResult<Row>>;

export type Transaction = { run: Run; client: Queryable };

export type LockedUser = { deletedAt: Date | null };

const ATTEMPTS = 3;

// Keeps a retryable error as it is, for the transaction to see.
const driverError = (error: unknown) => (isRetryable(error) ? error : toStorageError(error));

/** Runs `work` again as a whole after a serialization failure; its own errors pass unchanged. */
export async function transaction<T>(
  pool: pg.Pool,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    const client = await pool.connect().catch((error: unknown) => {
      throw toStorageError(error);
    });
    // A connection lost between two statements is an event, which unheard ends the process.
    const lost = (error: Error) => {
      logEvent('error', 'storage.unavailable', { error });
    };
    client.on('error', lost);
    const run: Run = async (text, values) => {
      try {
        return await client.query(text, values);
      } catch (error) {
        throw driverError(error);
      }
    };
    let broken = false;
    try {
      await run('begin');
      const result = await work({ run, client });
      await run('commit');
      return result;
    } catch (error) {
      try {
        await client.query('rollback');
      } catch (rollbackError) {
        broken = true;
        logEvent('error', 'storage.unavailable', { error: rollbackError });
      }
      if (!isRetryable(error)) throw error;
      if (attempt >= ATTEMPTS) throw toStorageError(error);
    } finally {
      client.off('error', lost);
      client.release(broken);
    }
  }
}

export async function firstRow<Row extends pg.QueryResultRow>(
  run: Run,
  text: string,
  values: unknown[],
): Promise<Row | undefined> {
  return (await run<Row>(text, values)).rows[0];
}

/** The users row is the lock of its partition: every write of devices and keys takes it first. */
export function inUser<T>(
  pool: pg.Pool,
  userId: UserId,
  work: (tx: Transaction, user: LockedUser | undefined) => Promise<T>,
): Promise<T> {
  return transaction(pool, async (tx) => {
    const statement = 'select deleted_at from users where user_id = $1 for update';
    const row = await firstRow<{ deleted_at: Date | null }>(tx.run, statement, [userId]);
    return work(tx, row && { deletedAt: row.deleted_at });
  });
}

export function inLiveUser<T>(
  pool: pg.Pool,
  userId: UserId,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return inUser(pool, userId, (tx, user) => {
    if (!user || user.deletedAt) throw new NotFoundError();
    return work(tx);
  });
}

type UserRow = {
  user_id: string;
  email_hash: string;
  opaque_record: Buffer | null;
  version: number;
  deleted_at: Date | null;
};

const toUser = (row: UserRow): User => ({
  userId: parseUserId(row.user_id),
  emailHash: emailHash(row.email_hash),
  ...(row.opaque_record && { opaqueRecord: row.opaque_record }),
  version: row.version,
  ...(row.deleted_at && { deletedAt: row.deleted_at.getTime() }),
});

export function createUsers(pool: pg.Pool): Users {
  return {
    async create({ userId, emailHash: hash, opaqueRecord }) {
      await query(
        pool,
        `insert into users (user_id, email_hash, opaque_record, version) values ($1, $2, $3, 1)`,
        [userId, hash, opaqueRecord ? Buffer.from(opaqueRecord) : null],
      );
    },
    async get(userId) {
      const { rows } = await query<UserRow>(pool, 'select * from users where user_id = $1', [
        userId,
      ]);
      return rows[0] && toUser(rows[0]);
    },
    async setOpaqueRecord(userId, expectedVersion, record) {
      const { rowCount } = await query(
        pool,
        `update users set opaque_record = $3, version = version + 1
         where user_id = $1 and version = $2 and deleted_at is null`,
        [userId, expectedVersion, Buffer.from(record)],
      );
      if (rowCount) return;
      const live = await query(
        pool,
        'select 1 from users where user_id = $1 and deleted_at is null',
        [userId],
      );
      throw live.rowCount ? new ConflictError() : new NotFoundError();
    },
    async markDeleted(userId, at) {
      assertInteger('at', at, 0);
      const { rowCount } = await query(
        pool,
        'update users set deleted_at = coalesce(deleted_at, $2) where user_id = $1',
        [userId, new Date(at)],
      );
      if (!rowCount) throw new NotFoundError();
    },
  };
}
