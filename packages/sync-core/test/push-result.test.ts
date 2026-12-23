import { encodePushRecord, type PushResult } from '@moneta/protocol';
import { expect, expectTypeOf, it } from 'vitest';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import type { QueuedCopy } from '../src/local/local-store.js';
import { isPushPending, reconcilePush } from '../src/sync/push-result.js';

const id = (n: number) => `01938c2a-0000-7000-8000-${String(n).padStart(12, '0')}`;
const spaceId = id(1);

function queued(n: number, version = 1): QueuedCopy {
  return {
    record: {
      ...{ spaceId, recordId: id(n), authorDeviceId: id(2), version },
      ...{ epoch: 0, format: 1, schemaVersion: 1, devSeq: n + version },
      ...{ prevHash: new Uint8Array(32), nonce: new Uint8Array(24).fill(version) },
      ...{ signature: new Uint8Array(64), ciphertext: new Uint8Array(272) },
    },
    ...{ deleted: false, batchId: null, queuedAt: 1 },
    ...{ attempts: 0, notBefore: 0, redoneAt: [], receipt: null },
  };
}

async function setup(...copies: QueuedCopy[]) {
  const store = new MemoryLocalStore();
  const add = (...entries: QueuedCopy[]) =>
    store.transact(spaceId, (draft) => {
      for (const entry of entries) {
        const { record } = entry;
        draft.queue.push(entry);
        draft.winners.set(record.recordId, {
          ...{ record, seq: null, state: 'verified', dirty: true },
          ...{ updatedAt: null, deletedAt: null, receivedAt: 1 },
        });
      }
    });
  await add(...copies);
  const records = Object.freeze(
    copies.map((q) => Object.freeze(encodePushRecord(q.record, q.deleted))),
  );
  const attempt = Object.freeze({ spaceId, request: Object.freeze({ records }) });
  return { add, attempt, store, read: () => store.read(spaceId) };
}

it('records mixed outcomes without promoting receipts to served state', async () => {
  const { store, attempt, read } = await setup(queued(3), queued(4), queued(5), queued(6));
  const results: PushResult['results'] = [
    { recordId: id(3), outcome: 'row', seq: 901 },
    { recordId: id(4), outcome: 'stub', seq: 902 },
    { recordId: id(5), outcome: 'refused_stub', seq: 903, reason: 'future_reason' },
    { recordId: id(6), outcome: 'refused', reason: 'conflict' },
  ];
  const reconciled = await reconcilePush(store, attempt, { results });
  expectTypeOf(reconciled.status).toEqualTypeOf<'applied' | 'malformed' | 'unknown_format'>();
  expect(reconciled).toEqual({
    status: 'applied',
    warnings: [5, 6].map((n) => ({ code: 'W12', spaceId, recordId: id(n) })),
  });
  const state = await read();
  expect(state.queue.map(({ receipt }) => receipt)).toEqual([
    { outcome: 'row', seq: 901, reason: null },
    { outcome: 'stub', seq: 902, reason: null },
    { outcome: 'refused_stub', seq: 903, reason: 'refused' },
    { outcome: 'refused', seq: null, reason: 'conflict' },
  ]);
  expect(state.queue.filter(isPushPending)).toEqual([state.queue[3]]);
  expect([...state.winners.values()].map(({ dirty, seq }) => [dirty, seq])).toEqual([
    [false, null],
    [false, null],
    [true, null],
    [true, null],
  ]);
  expect(state.evidence).toEqual([]);
  expect(state.cursor).toBe(0);
  expect(state.versions.size).toBe(0);

  await reconcilePush(store, attempt, {
    results: results.map((result) => ('seq' in result ? { ...result, seq: 1000 } : result)),
  });
  expect((await read()).queue).toEqual(state.queue);
});

it('applies an old reply only to the exact copy even with a newer dirty winner', async () => {
  const first = queued(3);
  const { add, attempt, store, read } = await setup(first);
  const other = queued(3);
  other.record.signature.fill(9);
  await add(other, queued(3, 2));
  await store.transact(spaceId, (draft) => {
    draft.queue.unshift(...draft.queue.splice(1, 1));
  });
  await reconcilePush(store, attempt, {
    results: [{ recordId: id(3), outcome: 'row', seq: 7 }],
  });
  const state = await read();
  expect(state.queue.map(({ receipt }) => receipt?.seq ?? null)).toEqual([null, 7, null]);
  expect(state.winners.get(id(3))).toMatchObject({ dirty: true, record: { version: 2 } });
});

const accepted = { recordId: id(3), outcome: 'row', seq: 7 };
const second = { recordId: id(4), outcome: 'stub', seq: 8 };

it.each([
  ['short', [accepted], []],
  ['long', [accepted, second, second], []],
  ['swapped', [second, accepted], []],
  ['wrong ID', [accepted, { ...second, recordId: id(5) }], []],
  ['invalid seq', [accepted, { ...second, seq: 0 }], []],
  ['missing seq', [accepted, { recordId: id(4), outcome: 'row' }], [id(4)]],
  ['null seq', [accepted, { ...second, seq: null }], [id(4)]],
  ['short missing seq', [{ recordId: id(3), outcome: 'row' }], []],
  ['swapped missing seq', [{ recordId: id(4), outcome: 'row' }, accepted], []],
  [
    'refusal beside a missing seq',
    [
      { recordId: id(3), outcome: 'refused', reason: 'conflict' },
      { recordId: id(4), outcome: 'row' },
    ],
    [id(4)],
  ],
] as const)('retries a %s result without committing', async (_label, results, warnedIds) => {
  const { attempt, store, read } = await setup(queued(3), queued(4));
  const before = await read();
  expect(await reconcilePush(store, attempt, { results })).toEqual({
    status: 'malformed',
    warnings: warnedIds.map((recordId) => ({ code: 'W12', spaceId, recordId })),
  });
  expect(await read()).toEqual(before);
});

it.each([true, false])(
  'handles whole-batch unknown_format with retryable=%s',
  async (retryable) => {
    const { attempt, store, read } = await setup(queued(3));
    const before = await read();
    expect(
      await reconcilePush(store, attempt, {
        error: { code: 'unknown_format', retryable, message: 'peer text' },
      }),
    ).toEqual({ status: retryable ? 'unknown_format' : 'malformed', warnings: [] });
    expect(await read()).toEqual(before);
  },
);

it('raises no missing-seq warning for a copy that already has a receipt', async () => {
  const { attempt, store } = await setup(queued(3));
  await reconcilePush(store, attempt, { results: [accepted] });
  const results = [{ recordId: id(3), outcome: 'row' }];
  expect(await reconcilePush(store, attempt, { results })).toEqual({
    status: 'malformed',
    warnings: [],
  });
});

it('does not report another retryable error as unknown_format', async () => {
  const { attempt, store } = await setup(queued(3));
  const error = { code: 'rate_limited', retryable: true, message: 'peer text' };
  expect(await reconcilePush(store, attempt, { error })).toEqual({
    status: 'malformed',
    warnings: [],
  });
});

it('rejects an invalid local attempt before touching the store', async () => {
  const { store, read } = await setup(queued(3));
  const before = await read();
  await expect(reconcilePush(store, { spaceId, request: { records: [] } }, null)).rejects.toThrow();
  expect(await read()).toEqual(before);
});
