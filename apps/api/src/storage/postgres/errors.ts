import pg from 'pg';
import { AlreadyExistsError, ConflictError, StorageError, UnavailableError } from '../errors.js';

const sqlState = (error: unknown) => (error instanceof pg.DatabaseError ? error.code : undefined);

export const isRetryable = (error: unknown): boolean =>
  ['40001', '40P01'].includes(sqlState(error) ?? '');

/**
 * Keeps nothing of the driver's error but its SQLSTATE: its message, detail and cause can quote
 * statements, values and the connection string.
 */
export function toStorageError(error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  if (isRetryable(error)) return new ConflictError();
  const code = sqlState(error);
  if (code === '23505') return new AlreadyExistsError();
  return new UnavailableError(code === undefined ? undefined : `postgres error ${code}`);
}
