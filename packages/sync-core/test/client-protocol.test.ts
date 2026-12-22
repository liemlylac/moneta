import * as P from '@moneta/protocol';
import { describe, expect, it } from 'vitest';

const SPACE = '01938c2a-0000-7000-8000-0000000000e1';
const RECORD = '01938c2a-0000-7000-8000-0000000000d1';
const record: P.RecordBytes = {
  ...{ spaceId: SPACE, recordId: RECORD, epoch: 0, schemaVersion: 1, format: 1, version: 1 },
  ...{ authorDeviceId: '01938c2a-0000-7000-8000-000000000001', devSeq: 1 },
  ...{ prevHash: new Uint8Array(32), nonce: new Uint8Array(24) },
  ...{ ciphertext: new Uint8Array(272), signature: new Uint8Array(64) },
};

describe('protocol package root', () => {
  it('registers the sync and messages endpoints', () => {
    const ids = P.ENDPOINTS.map((endpoint) => endpoint.id);
    for (const id of ['sync.pull', 'sync.push', 'messages.pull', 'messages.push'])
      expect(ids).toContain(id);
  });

  it('decodes what it encodes and reports bad entries without throwing', () => {
    const pushed = P.encodePushRecord(record, false);
    expect(P.decodeRecord(pushed)).toEqual({ ok: true, record });
    expect(P.decodeStub(pushed)).toEqual({ ok: false, reason: 'malformed' });
    const { deleted: _deleted, ...columns } = pushed;
    const row = { ...columns, seq: 1, updatedAt: '2026-08-11T09:12:00.000Z', deletedAt: null };
    expect(P.parsePullEntry(row, SPACE)).toMatchObject({ ok: true });
    expect(P.parsePullEntry({ ...row, note: 'x' }, SPACE)).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });

  it('parses pages and push results', () => {
    expect(P.PullPage.parse({ records: [], nextSeq: 0, hasMore: false }).hasMore).toBe(false);
    const results = [{ recordId: RECORD, outcome: 'row', seq: 1 }];
    expect(P.PushResult.parse({ results }).results).toHaveLength(1);
    expect(P.PushResult.safeParse({ results: [{ recordId: RECORD }] }).success).toBe(false);
  });

  it('keeps a page with a bad entry and fails an invalid page', () => {
    const page = P.PullPage.parse({ records: [{ junk: 1 }], nextSeq: 1, hasMore: false });
    expect(P.parsePullEntry(page.records[0], SPACE)).toEqual({ ok: false, reason: 'malformed' });
    expect(P.PullPage.safeParse({ records: {}, nextSeq: 0, hasMore: false }).success).toBe(false);
  });
});
