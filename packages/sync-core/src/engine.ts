import type { Envelope } from '@moneta/schema';

export interface SyncStorage {
  getCursor(spaceId: string): Promise<number>;
  setCursor(spaceId: string, seq: number): Promise<void>;
  /** Only verified entries from records_enc may reach derived tables. */
  upsertEncrypted(records: Envelope[]): Promise<void>;
  getDirty(spaceId: string): Promise<Envelope[]>;
  markClean(recordIds: string[], seqByRecordId: Record<string, number>): Promise<void>;
}

export interface SyncTransport {
  pull(
    spaceId: string,
    since: number,
    limit: number,
  ): Promise<{ records: Envelope[]; nextSeq: number; hasMore: boolean }>;
  push(spaceId: string, records: Envelope[]): Promise<Record<string, number>>;
}

/** Advance to nextSeq after processing the page, even if individual entries fail verification. */
export async function pullLoop(
  spaceId: string,
  storage: SyncStorage,
  transport: SyncTransport,
): Promise<void> {
  throw new Error('not implemented');
}

/** Retry identical writes until stored as a row or a stub. */
export async function pushPending(
  spaceId: string,
  storage: SyncStorage,
  transport: SyncTransport,
): Promise<void> {
  throw new Error('not implemented');
}

/** Rebuild derived tables from verified records in records_enc. */
export async function rebuildDerived(spaceId: string): Promise<void> {
  throw new Error('not implemented');
}
