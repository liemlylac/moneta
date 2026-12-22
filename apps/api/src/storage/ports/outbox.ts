import type { SpaceId, UserId } from '../keys.js';

export type OutboxPartition =
  | { readonly kind: 'space'; readonly key: SpaceId }
  | { readonly kind: 'user'; readonly key: UserId };

export type OutboxId = OutboxPartition & { readonly localId: string };

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type OutboxEvent = { kind: string; payload: Json };
export type OutboxEntry = OutboxEvent & { id: OutboxId };

export interface Outbox {
  // For the sweep behind the queue notification, never a request path. Lists partitions holding an
  // unprocessed, unleased entry, oldest such entry first.
  listPending(limit: number): Promise<OutboxPartition[]>;
  claim(partition: OutboxPartition, limit: number, leaseMs: number): Promise<OutboxEntry[]>;
  // Delivery is idempotent, so even a consumer with an expired lease can ack.
  ack(id: OutboxId): Promise<void>;
  // olderThan is an exclusive Unix timestamp in milliseconds.
  // Returns the number of entries removed.
  purgeProcessed(partition: OutboxPartition, olderThan: number): Promise<number>;
}

// Bind the writer to the same transaction as the authoritative write.
export interface OutboxWriter {
  append(partition: OutboxPartition, event: OutboxEvent): Promise<OutboxId>;
}
