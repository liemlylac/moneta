import type { RecordEnvelope } from '@moneta/crypto';
import { MAX_VERSION } from '@moneta/crypto';
import { z } from 'zod';

const Id = z.uuid();
const uint = z.number().int().nonnegative();
const bytes = (length?: number) =>
  z
    .instanceof(Uint8Array)
    .refine((b) => length === undefined || b.length === length)
    .transform((b): Uint8Array => new Uint8Array(b));
const Row = z.strictObject({
  spaceId: Id,
  recordId: Id,
  authorDeviceId: Id,
  epoch: uint,
  schemaVersion: uint,
  format: uint,
  version: z.number().int().min(1).max(MAX_VERSION),
  devSeq: z.number().int().positive(),
  prevHash: bytes(32),
  nonce: bytes(24),
  ciphertext: bytes(),
  signature: bytes(64),
});

export interface HeldSnapshot {
  revision: number;
  rows: RecordEnvelope[];
}

// Per-wallet, layer 1. Callers verify copies before committing and again on every read.
export interface HeldLinks {
  read(walletId: string): Promise<HeldSnapshot>;
  replace(walletId: string, revision: number, rows: readonly RecordEnvelope[]): Promise<void>;
}

export class MemoryHeldLinks implements HeldLinks {
  private readonly wallets = new Map<string, HeldSnapshot>();

  async read(walletId: string): Promise<HeldSnapshot> {
    Id.parse(walletId);
    return structuredClone(this.wallets.get(walletId) ?? { revision: 0, rows: [] });
  }

  async replace(
    walletId: string,
    revision: number,
    rows: readonly RecordEnvelope[],
  ): Promise<void> {
    Id.parse(walletId);
    uint.parse(revision);
    const parsed = z.array(Row).safeParse(rows);
    if (!parsed.success) throw new Error('held_links: malformed');
    const next = parsed.data;
    if (
      next.some((row) => row.spaceId !== walletId) ||
      new Set(next.map((row) => row.recordId)).size !== next.length
    )
      throw new Error('held_links: invalid partition');
    if ((this.wallets.get(walletId)?.revision ?? 0) !== revision)
      throw new Error('held_links: revision conflict');
    this.wallets.set(walletId, { revision: revision + 1, rows: next });
  }
}
