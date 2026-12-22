import { toBase64url } from '@moneta/schema';
import { describe, expect, it } from 'vitest';
import * as S from '../src/index.js';

const b64 = (n: number) => toBase64url(new Uint8Array(n).fill(7));
const space = '01938c2a-0000-7000-8000-0000000000e1';
const other = '01938c2a-0000-7000-8000-0000000000e2';
const recordId = '01938c2a-0000-7000-8000-0000000000d1';
const common = {
  ...{ spaceId: space, recordId, epoch: 0, schemaVersion: 1, format: 1, version: 1, devSeq: 1 },
  ...{ authorDeviceId: recordId, prevHash: b64(32), nonce: b64(24), signature: b64(64) },
};
const push = { ...common, ciphertext: b64(272), deleted: false };
const at = '2026-08-11T09:12:00.000Z';
const row = { ...common, ciphertext: b64(272), seq: 1, updatedAt: at, deletedAt: null };
const stub = { ...common, ciphertextHash: b64(32), seq: 2, supersededAt: at };
const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

it('bounds the pull queries', () => {
  expect([S.MAX_PULL_LIMIT, S.MAX_PUSH_RECORDS]).toEqual([500, 500]);
  expect(S.SyncPullQuery.parse({ since: '0', limit: '500' })).toEqual({ since: 0, limit: 500 });
  for (const limit of [0, 501, 1.5, '', '1e2', '01'])
    expect(ok(S.SyncPullQuery, { since: 0, limit })).toBe(false);
  for (const query of [{ limit: 1 }, { since: -1, limit: 1 }, { since: 0, limit: 1, before: 2 }])
    expect(ok(S.SyncPullQuery, query)).toBe(false);
  expect(ok(S.MessagesPullQuery, { before: 1, limit: 50 })).toBe(true);
  expect(ok(S.MessagesPullQuery, { since: 0, limit: 500 })).toBe(true);
  for (const query of [{ before: 5, since: 1, limit: 1 }, { limit: 1 }, { before: 0, limit: 1 }])
    expect(ok(S.MessagesPullQuery, query)).toBe(false);
  expect(ok(S.MessagesPullQuery, { since: 0, limit: 501 })).toBe(false);
});

it('parses an open page and leaves its entries unread', () => {
  const page = { records: [null, { junk: 1 }], nextSeq: 0, hasMore: false };
  expect(S.PullPage.parse({ ...page, extra: 1 })).toEqual(page);
  for (const bad of [{ records: {} }, { nextSeq: -1 }, { hasMore: undefined }])
    expect(ok(S.PullPage, { ...page, ...bad })).toBe(false);
});

describe('parsePullEntry', () => {
  it.each([row, stub])('accepts a row or a stub', (entry) => {
    expect(S.parsePullEntry(entry, space)).toEqual({ ok: true, entry });
  });

  it.each([
    ...[{ ...row, spaceId: other }, { ...stub, spaceId: other }, { ...row, amount: 1 }, push],
    ...[{ ...row, ciphertextHash: b64(32) }, JSON.parse('{"__proto__":1}'), null, 'row', []],
    JSON.parse(`{"__proto__":{},${JSON.stringify(row).slice(1)}`),
  ])('reports %j as malformed', (value) => {
    expect(S.parsePullEntry(value, space)).toEqual({ ok: false, reason: 'malformed' });
  });
});

it('takes a closed push of 1 to 500 records of the path space', () => {
  const body = S.pushRequestFor(space);
  const of = (n: number) => ({ records: Array.from({ length: n }, () => push) });
  expect(ok(body, of(1)) && ok(body, of(500))).toBe(true);
  expect(ok(body, of(0)) || ok(body, of(501))).toBe(false);
  expect(ok(body, { ...of(1), extra: 1 })).toBe(false);
  for (const bad of [{ seq: 1 }, { updatedAt: at }, { deleted: undefined }, { amount: 1 }])
    expect(ok(S.PushRecord, { ...push, ...bad })).toBe(false);
  const foreign = { ...push, spaceId: other };
  expect(ok(body, { records: [foreign] })).toBe(false);
  expect(ok(body, { records: [push, foreign] })).toBe(false);
  expect(ok(S.PushRequest, { records: [push, foreign] })).toBe(false);
  expect(ok(S.PushRequest, of(0))).toBe(false);
});

it('parses an open push result with the fields of each outcome', () => {
  const results = [
    { recordId, outcome: 'row', seq: 1 },
    { recordId, outcome: 'stub', seq: 2 },
    { recordId, outcome: 'refused_stub', seq: 3, reason: 'conflict' },
    { recordId, outcome: 'refused', reason: 'added_later' },
  ];
  const open = { results: results.map((r) => ({ ...r, extra: 1 })), extra: 1 };
  expect(S.PushResult.parse(open)).toEqual({ results });
  for (const result of results) {
    for (const key of Object.keys(result))
      expect(ok(S.PushOutcome, { ...result, [key]: undefined })).toBe(false);
  }
  expect(ok(S.PushOutcome, { recordId, outcome: 'merged', seq: 1 })).toBe(false);
});

it('registers the four endpoints with closed params and queries', () => {
  const all = [...S.SYNC_ENDPOINTS, ...S.MESSAGES_ENDPOINTS];
  const shape = (e: S.Endpoint) => `${e.id} ${e.method} ${e.path} ${e.role} ${e.auth}`;
  expect(all.map(shape)).toEqual([
    'sync.pull GET /sync/{spaceId} sync dpop',
    'sync.push POST /sync/{spaceId}/batch sync dpop',
    'messages.pull GET /messages/{spaceId} messages dpop',
    'messages.push POST /messages/{spaceId}/batch messages dpop',
  ]);
  const [pull, syncPush, messagesPull, messagesPush] = all as S.Endpoint[];
  expect([pull?.query, messagesPull?.query]).toEqual([S.SyncPullQuery, S.MessagesPullQuery]);
  expect([pull?.response, syncPush?.response]).toEqual([S.PullPage, S.PushResult]);
  expect([syncPush?.body, messagesPush?.body]).toEqual([S.PushRequest, S.PushRequest]);
  for (const { params } of all) {
    expect(ok(params, { spaceId: space })).toBe(true);
    expect(ok(params, { spaceId: 'x' })).toBe(false);
  }
  const accepts = (e: S.Endpoint | undefined, query: object) => ok(e!.query!, query);
  const kinds = ['ledger', 'personal', 'chat'];
  expect(kinds.map((kind) => accepts(syncPush, { kind }))).toEqual([true, true, false]);
  expect(kinds.map((kind) => accepts(messagesPush, { kind }))).toEqual([false, false, true]);
  expect(accepts(syncPush, { parentSpaceId: other })).toBe(true);
  expect(accepts(syncPush, { parentSpaceId: 'x' })).toBe(false);
});
