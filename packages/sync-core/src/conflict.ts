import type { Envelope } from '@moneta/schema';

/**
 * The server cannot decrypt, so it cannot merge.
 * The only workable strategy: last-write-wins per record,
 * tie-broken by deviceId (string comparison, so every device reaches the same result).
 */
export function resolveConflict(local: Envelope, remote: Envelope): Envelope {
  throw new Error('not implemented');
}
