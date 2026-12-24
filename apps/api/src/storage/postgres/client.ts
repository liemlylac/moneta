import pg from 'pg';
import { UnavailableError } from '../errors.js';
import { isRetryable, toStorageError } from './errors.js';
import type { PostgresConfig } from './migrate.js';

export type Queryable = Pick<pg.Pool, 'query'>;

export type Timeouts = { connectMs: number; migrateMs: number; closeMs: number };
export const defaultTimeouts: Timeouts = { connectMs: 10_000, migrateMs: 300_000, closeMs: 10_000 };

const ATTEMPTS = 3;

/** Role credentials apply only to an instance that runs exactly one role. */
export function roleConfig(postgres: PostgresConfig, roles: readonly string[]): PostgresConfig {
  const [role, ...others] = roles;
  const credentials = Object.entries(postgres.role_credentials).find(([name]) => name === role);
  return others.length === 0 && credentials ? { ...postgres, ...credentials[1] } : postgres;
}

export function createPool(
  connection: pg.ClientConfig,
  { pool, statement_timeout }: PostgresConfig,
  { connectMs }: Timeouts,
  onError: (error: Error) => void,
): pg.Pool {
  const created = new pg.Pool({
    ...connection,
    min: pool.min,
    max: pool.max,
    statement_timeout,
    // The client's own limit, for a server that stops answering at all.
    query_timeout: statement_timeout + connectMs,
    connectionTimeoutMillis: connectMs,
  });
  // Without a listener, losing an idle connection ends the process.
  created.on('error', onError);
  return created;
}

/** One statement; `attempts: 1` inside a transaction, which only its owner can run again. */
export async function query<Row extends pg.QueryResultRow>(
  db: Queryable,
  text: string,
  values: unknown[],
  attempts = ATTEMPTS,
): Promise<pg.QueryResult<Row>> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await db.query<Row>(text, values);
    } catch (error) {
      if (attempt >= attempts || !isRetryable(error)) throw toStorageError(error);
    }
  }
}

export function assertInteger(name: string, value: number, min: number): void {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RangeError(`${name} must be an integer of at least ${String(min)}`);
  }
}

// The abandoned work is left to fail on its own; a boot that times out ends the process.
export async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new UnavailableError('postgres did not answer in time'));
    }, ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
