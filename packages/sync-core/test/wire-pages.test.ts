import {
  encodePushRecord,
  MAX_PULL_LIMIT,
  MAX_PUSH_RECORDS,
  type PushRequest,
  type RecordBytes,
} from '@moneta/protocol';
import { toBase64url } from '@moneta/schema';
import { expect, expectTypeOf, it } from 'vitest';
import { decodePage, encodeBatch } from '../src/sync/wire-pages.js';

const spaceId = '01890a5d-ac96-774b-bcce-b30200000001';
const otherSpaceId = '01890a5d-ac96-774b-bcce-b30200000002';
const record: RecordBytes = {
  spaceId,
  recordId: '01890a5d-ac96-774b-bcce-b30200000003',
  authorDeviceId: '01890a5d-ac96-774b-bcce-b30200000004',
  epoch: 0,
  schemaVersion: 1,
  format: 1,
  version: 1,
  devSeq: 1,
  prevHash: new Uint8Array(32),
  nonce: new Uint8Array(24),
  ciphertext: new Uint8Array(272),
  signature: new Uint8Array(64),
};
const copy = { record, deleted: false };
const { deleted: _deleted, ...signed } = encodePushRecord(record, false);
const row = { ...signed, seq: 1, updatedAt: '2026-08-11T09:12:00.000Z', deletedAt: null };
const page = (...records: unknown[]) => ({ records, nextSeq: records.length, hasMore: true });

it('keeps ordered entries and the cursor when individual entries are malformed or foreign', () => {
  const broken = { seq: 2, recordId: 'bad', authorDeviceId: 'bad' };
  const { recordId, authorDeviceId } = record;
  const foreign = { ...row, spaceId: otherSpaceId, seq: 3 };
  const following = { ...row, seq: 5 };
  const raw = { ...page(row, broken, foreign, null, following), futureField: 'ignored' };
  const result = decodePage(raw, spaceId);
  expect(result).toMatchObject({
    nextSeq: 5,
    hasMore: true,
    entries: [
      { kind: 'row', record, hints: { seq: 1 } },
      {
        kind: 'rejected',
        reason: 'malformed',
        hints: { seq: 2, recordId: null, authorDeviceId: null },
      },
      { kind: 'rejected', reason: 'malformed', hints: { seq: 3, recordId, authorDeviceId } },
      { kind: 'rejected', reason: 'malformed', hints: { seq: null, recordId: null } },
      { kind: 'row', record, hints: { seq: 5 } },
    ],
  });
  expect(result).not.toHaveProperty('futureField');
  expectTypeOf(result.nextSeq).toEqualTypeOf<number>();
  type Row = Extract<(typeof result.entries)[number], { kind: 'row' }>;
  expectTypeOf<Row['record']>().toEqualTypeOf<RecordBytes>();
});

it('throws on a broken page or one above the pull count cap', () => {
  expect(() => decodePage({ ...page(row), nextSeq: -1 }, spaceId)).toThrow();
  expect(() => decodePage({ ...page(row), records: {} }, spaceId)).toThrow();
  expect(() => decodePage(page(), 'bad')).toThrow();
  const entries = Array.from({ length: MAX_PULL_LIMIT }, () => null);
  expect(decodePage(page(...entries), spaceId).entries).toHaveLength(MAX_PULL_LIMIT);
  expect(() => decodePage(page(...entries, null), spaceId)).toThrow(RangeError);
  expect(() => decodePage(page(row, row), spaceId, { maxPullPage: 1 })).toThrow(RangeError);
  expect(() => decodePage(page(), spaceId, { maxPullPage: MAX_PULL_LIMIT + 1 })).toThrow();
});

it('enforces the pull ciphertext limit alongside the envelope padding rule', () => {
  const withSize = (size: number) => ({ ...row, ciphertext: toBase64url(new Uint8Array(size)) });
  const raw = page(withSize(65_296), withSize(65_520), withSize(65_552));
  expect(decodePage(raw, spaceId).entries.map((entry) => entry.kind)).toEqual([
    'row',
    'rejected',
    'rejected',
  ]);
  expect(
    decodePage(page(raw.records[0]), spaceId, { maxRecordSize: 65_296 }).entries[0]?.kind,
  ).toBe('row');
  expect(decodePage(raw, spaceId, { maxRecordSize: 65_295 })).toMatchObject({
    nextSeq: 3,
    entries: Array.from({ length: 3 }, () => ({ kind: 'rejected', reason: 'malformed' })),
  });
  expect(() => decodePage(raw, spaceId, { maxRecordSize: 65_537 })).toThrow();
});

it('encodes ordered records with their own deletion hints', () => {
  const second = { ...record, version: 2, devSeq: 2 };
  const batch = encodeBatch([copy, { record: second, deleted: true }], spaceId);
  expectTypeOf(batch).toEqualTypeOf<PushRequest>();
  expect(batch.records).toEqual([
    { ...signed, deleted: false },
    { ...signed, deleted: true, version: 2, devSeq: 2 },
  ]);
});

it('refuses malformed records, empty batches, and records outside the requested space', () => {
  expect(() => encodeBatch([], spaceId)).toThrow();
  expect(() => encodeBatch([copy], otherSpaceId)).toThrow();
  expect(() => encodeBatch([copy], 'bad')).toThrow();
  expect(() =>
    encodeBatch([copy, { ...copy, record: { ...record, spaceId: otherSpaceId } }], spaceId),
  ).toThrow();
  expect(() => encodeBatch([{ ...copy, record: { ...record, format: 0 } }], spaceId)).toThrow();
});

it('enforces protocol and configured push limits', () => {
  expect(() =>
    encodeBatch(
      Array.from({ length: MAX_PUSH_RECORDS + 1 }, () => copy),
      spaceId,
    ),
  ).toThrow(RangeError);
  expect(encodeBatch([copy, copy], spaceId, { maxRecordsPerPush: 2 }).records).toHaveLength(2);
  expect(() => encodeBatch([copy, copy], spaceId, { maxRecordsPerPush: 1 })).toThrow(RangeError);
  expect(() => encodeBatch([copy], spaceId, { maxRecordsPerPush: MAX_PUSH_RECORDS + 1 })).toThrow();
  expect(() => encodeBatch([copy], spaceId, { maxRecordSize: 271 })).toThrow(RangeError);
  expect(() => encodeBatch([copy], spaceId, { maxRecordSize: 65_537 })).toThrow();
  expect(encodeBatch([copy], spaceId, { maxRecordSize: 272 }).records).toHaveLength(1);
});
