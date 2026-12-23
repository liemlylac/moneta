import {
  decodeRecord,
  decodeStub,
  encodePushRecord,
  MAX_PULL_LIMIT,
  MAX_PUSH_RECORDS,
  parsePullEntry,
  PullPage,
  pushRequestFor,
  type PushRequest,
  type RecordBytes,
  type StubBytes,
} from '@moneta/protocol';
import { Envelope, type RecordStub } from '@moneta/schema';
import { z } from 'zod';
import type { QueuedCopy, Rejection } from '../local/local-store.js';

const MAX_RECORD_SIZE = 65_536;
const limitsSchema = z.object({
  maxPullPage: z.int().min(1).max(MAX_PULL_LIMIT).default(MAX_PULL_LIMIT),
  maxRecordsPerPush: z.int().min(1).max(MAX_PUSH_RECORDS).default(MAX_PUSH_RECORDS),
  maxRecordSize: z.int().min(1).max(MAX_RECORD_SIZE).default(MAX_RECORD_SIZE),
});

type Limits = z.input<typeof limitsSchema>;
type RejectionHints = Pick<Rejection, 'seq' | 'recordId' | 'authorDeviceId'>;
type PageEntry =
  | { kind: 'row'; record: RecordBytes; hints: Pick<Envelope, 'seq' | 'updatedAt' | 'deletedAt'> }
  | { kind: 'stub'; stub: StubBytes; hints: Pick<RecordStub, 'seq' | 'supersededAt'> }
  | { kind: 'rejected'; reason: 'malformed'; hints: RejectionHints };

type DecodedPage = Pick<PullPage, 'nextSeq' | 'hasMore'> & { entries: PageEntry[] };

const { seq, recordId, authorDeviceId } = Envelope.shape;
const rejectionHints = z.object({
  seq: seq.nullable().catch(null),
  recordId: recordId.nullable().catch(null),
  authorDeviceId: authorDeviceId.nullable().catch(null),
});

function malformed(raw: unknown): PageEntry {
  const parsed = rejectionHints.safeParse(raw);
  const hints = parsed.success ? parsed.data : { seq: null, recordId: null, authorDeviceId: null };
  return { kind: 'rejected', reason: 'malformed', hints };
}

function decodeEntry(raw: unknown, spaceId: string, maxCiphertextChars: number): PageEntry {
  // Bound allocation before the shared schema decodes canonical base64url.
  if (
    typeof raw === 'object' &&
    raw !== null &&
    'ciphertext' in raw &&
    typeof raw.ciphertext === 'string' &&
    raw.ciphertext.length > maxCiphertextChars
  ) {
    return malformed(raw);
  }

  const parsed = parsePullEntry(raw, spaceId);
  if (!parsed.ok) return malformed(raw);
  const { entry } = parsed;
  if ('ciphertext' in entry) {
    const decoded = decodeRecord(entry);
    const { seq, updatedAt, deletedAt } = entry;
    return decoded.ok
      ? { kind: 'row', record: decoded.record, hints: { seq, updatedAt, deletedAt } }
      : malformed(entry);
  }

  const decoded = decodeStub(entry);
  const { seq, supersededAt } = entry;
  return decoded.ok
    ? { kind: 'stub', stub: decoded.record, hints: { seq, supersededAt } }
    : malformed(entry);
}

export function decodePage(raw: unknown, spaceId: string, limits: Limits = {}): DecodedPage {
  const { maxPullPage, maxRecordSize } = limitsSchema.parse(limits);
  Envelope.shape.spaceId.parse(spaceId);
  const { records, nextSeq, hasMore } = PullPage.parse(raw);
  if (records.length > maxPullPage) throw new RangeError('pull page exceeds record count limit');
  const maxCiphertextChars = Math.ceil((maxRecordSize * 4) / 3);
  return {
    nextSeq,
    hasMore,
    entries: records.map((entry) => decodeEntry(entry, spaceId, maxCiphertextChars)),
  };
}

export function encodeBatch(
  copies: readonly Pick<QueuedCopy, 'record' | 'deleted'>[],
  spaceId: string,
  limits: Limits = {},
): PushRequest {
  const { maxRecordsPerPush, maxRecordSize } = limitsSchema.parse(limits);
  Envelope.shape.spaceId.parse(spaceId);
  if (copies.length > maxRecordsPerPush)
    throw new RangeError('push batch exceeds record count limit');
  const records = copies.map(({ record, deleted }) => {
    if (record.ciphertext.length > maxRecordSize) {
      throw new RangeError('push record exceeds ciphertext limit');
    }
    return encodePushRecord(record, deleted);
  });
  return pushRequestFor(spaceId).parse({ records });
}
