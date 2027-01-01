import { MemoryKeyStore } from '@moneta/crypto';
import { expect, expectTypeOf, it, vi } from 'vitest';
import { RequestError } from '../src/client/request.js';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import type { ApplyResult } from '../src/sync/apply-records.js';
import type { QueuedCopy } from '../src/local/local-store.js';
import type { ClientWarning } from '../src/local/warnings.js';
import { pushPending } from '../src/sync/push.js';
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
async function setup(...queue: QueuedCopy[]) {
  const store = new MemoryLocalStore();
  await store.transact(spaceId, (d) => d.queue.push(...queue));
  const lookup = async () => undefined;
  const push = vi.fn(
    async (_id: string, batch: readonly QueuedCopy[]): Promise<{ response: unknown }> => ({
      response: {
        results: batch.map(({ record }) => ({
          outcome: 'stub',
          recordId: record.recordId,
          seq: record.devSeq,
        })),
      },
    }),
  );
  const pull = vi.fn(async (): Promise<never> => {
    throw Error('unexpected pull');
  });
  const o = {
    store,
    spaceId,
    deviceId: id(2),
    lookup: { held: lookup, fetch: lookup },
    self: { userId: 'u_a', serverName: 'a.example' },
    signer: new MemoryKeyStore(),
    isRevoked: () => false,
    ownDevices: new Set([id(2)]),
    uekSecret: new Uint8Array(32),
    spaceKind: 'ledger' as const,
    fullResync: false,
    push,
    pull,
    clock: () => 10,
    baseMs: 10,
    capMs: 50,
  };
  return { o, read: async () => (await store.read(spaceId)).queue };
}
it('isolates malformed and oversized copies, respects counts and ignores another device', async () => {
  expectTypeOf(pushPending).returns.resolves.toEqualTypeOf<ClientWarning[]>();
  const bad = queued(4),
    foreign = queued(8),
    large = queued(9);
  bad.record.signature = new Uint8Array(1);
  foreign.record.authorDeviceId = id(1);
  large.record.ciphertext = new Uint8Array(528);
  const { o, read } = await setup(queued(3), bad, queued(5), queued(6), foreign, large);
  const warnings = await pushPending({
    ...o,
    limits: { maxRecordsPerPush: 2, maxRecordSize: 272 },
  });
  expect(o.push.mock.calls.map((c) => c[1].map((q) => q.record.recordId))).toEqual([
    [id(3), id(5)],
    [id(6)],
  ]);
  expect(warnings.map((w) => 'recordId' in w && w.recordId)).toEqual([id(4), id(9)]);
  expect((await read()).map((q) => q.receipt?.outcome)).toEqual([
    'stub',
    undefined,
    'stub',
    'stub',
    undefined,
    undefined,
  ]);
  expect(o.pull).not.toHaveBeenCalled();
});
it('persists lost response delays and retries identical links at the deadline', async () => {
  const first = queued(3);
  const { o, read } = await setup(first);
  o.push
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce({ response: { results: [] } })
    .mockRejectedValueOnce(
      new RequestError('sync.push', 'server', { retryable: true, retryAfterSeconds: 3 }),
    );
  for (const [now, due] of [
    [10, 20],
    [20, 40],
    [40, 3040],
  ] as const) {
    expect(await pushPending({ ...o, clock: () => now })).toEqual([
      { code: 'W12', spaceId, recordId: id(3) },
    ]);
    expect((await read())[0]?.notBefore).toBe(due);
    await pushPending({ ...o, clock: () => due - 1 });
  }
  await pushPending({ ...o, clock: () => 3040 });
  expect(o.push.mock.calls.map((c) => c[1][0]?.record)).toEqual(Array(4).fill(first.record));
  expect((await read())[0]?.receipt).toEqual({ outcome: 'stub', seq: 4, reason: null });
});
it('keeps unknown format and mixed outcomes atomic across restarts', async () => {
  const group = [queued(3), queued(4)].map((q) => ({ ...q, batchId: id(4) }));
  const { o, read } = await setup(...group, queued(5));
  o.push.mockResolvedValueOnce({
    response: { error: { code: 'unknown_format', message: '', retryable: true } },
  });
  await pushPending(o);
  expect((await read()).map((q) => q.receipt?.outcome)).toEqual([undefined, undefined, 'stub']);
  o.push.mockResolvedValueOnce({
    response: {
      results: [
        { recordId: id(3), outcome: 'row', seq: 8 },
        { recordId: id(4), outcome: 'refused', reason: 'conflict' },
      ],
    },
  });
  await pushPending({ ...o, clock: () => 20 });
  expect((await read()).slice(0, 2).map((q) => q.receipt)).toEqual([null, null]);
  await pushPending({ ...o, clock: () => 40 });
  expect(o.push.mock.calls.map((c) => c[1].map((q) => q.record.recordId))).toEqual([
    [id(3), id(4)],
    [id(5)],
    [id(3), id(4)],
    [id(3), id(4)],
  ]);
});
it('does not recover only part of a transition from a partial pull', async () => {
  const copies = [queued(3), queued(4)].map((q) => ({ ...q, batchId: id(4) }));
  const { o, read } = await setup(...copies);
  const first = copies[0];
  if (!first) throw Error();
  o.push.mockResolvedValueOnce({ response: { results: [] } });
  await pushPending({
    ...o,
    judged: new Map([
      [id(3), [{ record: first.record, seq: 21 }]],
    ]) as unknown as ApplyResult['judged'],
  });
  expect((await read()).map((q) => q.receipt)).toEqual([null, null]);
});
it('retains refusals with no receipt and stops on authorization failure', async () => {
  const { o, read } = await setup(queued(3));
  o.push.mockResolvedValueOnce({
    response: { results: [{ recordId: id(3), outcome: 'refused', reason: 'conflict' }] },
  });
  await pushPending(o);
  expect((await read())[0]?.receipt).toEqual({ outcome: 'refused', seq: null, reason: 'conflict' });
  o.push.mockRejectedValueOnce(new RequestError('sync.push', 'server', { retryable: false }));
  await expect(pushPending({ ...o, clock: () => 20 })).rejects.toMatchObject({ failure: 'server' });
  expect((await read())[0]?.notBefore).toBe(40);
});
