import type { Envelope } from '@moneta/schema';

export interface SyncStorage {
  getCursor(walletId: string): Promise<number>;
  setCursor(walletId: string, seq: number): Promise<void>;
  /** Write into records_enc (layer 1), then decrypt into tx (layer 2). Never write tx directly. */
  upsertEncrypted(records: Envelope[]): Promise<void>;
  getDirty(walletId: string): Promise<Envelope[]>;
  markClean(recordIds: string[], seqByRecordId: Record<string, number>): Promise<void>;
}

export interface SyncTransport {
  pull(
    walletId: string,
    since: number,
    limit: number,
  ): Promise<{ records: Envelope[]; nextSeq: number; hasMore: boolean }>;
  push(walletId: string, records: Envelope[]): Promise<Record<string, number>>;
}

/** Pull until hasMore = false. Only advance the cursor after writing AND decrypting. */
export async function pullLoop(
  walletId: string,
  storage: SyncStorage,
  transport: SyncTransport,
): Promise<void> {
  throw new Error('not implemented');
}

/** Push is idempotent because recordId is a client-generated UUIDv7. Retry freely. */
export async function pushPending(
  walletId: string,
  storage: SyncStorage,
  transport: SyncTransport,
): Promise<void> {
  throw new Error('not implemented');
}

/** Drop the tx table and rebuild it from records_enc. Call after a key rotation or a migrate(). */
export async function rebuildDerived(walletId: string): Promise<void> {
  throw new Error('not implemented');
}
