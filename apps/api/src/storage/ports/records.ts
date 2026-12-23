import type { PushOutcome, PushRecord } from '@moneta/protocol';
import type { Envelope, RecordStub } from '@moneta/schema';
import type { z } from 'zod';
import type { SpaceId } from '../keys.js';

export type RecordEntry = Envelope | RecordStub;

export type RecordCommitItem = {
  envelope: Omit<PushRecord, 'deleted'>;
  deleted: boolean;
} & ({ store: 'normal'; immutable?: boolean | undefined } | { store: 'stub_only'; reason: string });

export type RecordCommit = {
  expectedRevision: number;
  create?: { kind: 'ledger' | 'personal' | 'chat'; parentSpaceId?: SpaceId };
  items: readonly RecordCommitItem[];
  requireAll?: boolean;
};

export type RecordCommitResult =
  | { status: 'stale'; revision: number }
  | { status: 'committed' | 'rejected'; results: z.infer<typeof PushOutcome>[] };

export interface Records {
  commit(spaceId: SpaceId, batch: RecordCommit): Promise<RecordCommitResult>;
  // The cursor is exclusive in either direction.
  readRange(
    spaceId: SpaceId,
    afterSeq: number,
    limit: number,
    direction: 'asc' | 'desc',
  ): Promise<RecordEntry[]>;
  // Returns stubs in ascending seq order.
  getStubs(spaceId: SpaceId, ids: readonly string[]): Promise<RecordStub[]>;
  // Exclusive Unix timestamp in milliseconds. Returns the number of rows and stubs removed.
  purgeBefore(spaceId: SpaceId, horizon: number): Promise<number>;
}
