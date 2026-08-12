import { v7 } from 'uuid';

/**
 * `record_id` must be a UUIDv7 (CLAUDE.md invariant #7) — its embedded timestamp keeps
 * `records_enc` roughly insertion-ordered and makes client-generated ids safe to use as the
 * server's idempotency key.
 */
export function uuidv7(): string {
  return v7();
}
