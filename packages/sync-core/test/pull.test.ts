import type { ProgressEvent } from '../src/presentation/progress.js';
import { expect, it, vi } from 'vitest';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import { MemoryTrustStore } from '../src/local/trust-store.js';
import { RequestError } from '../src/client/request.js';
import { MemoryDerivedStore, ViewError } from '../src/sync/projection.js';
import { pullLoop } from '../src/sync/pull.js';
import { decodePage } from '../src/sync/wire-pages.js';
const spaceId = '01890a5d-ac96-774b-bcce-b302499b0000';
const page = (nextSeq: number, hasMore: boolean, ...seqs: number[]) => ({
  records: seqs.map((seq) => ({ seq })),
  nextSeq,
  hasMore,
});
function setup(pages: unknown[], chat = false, id = spaceId) {
  const store = new MemoryLocalStore(),
    trust = new MemoryTrustStore();
  const spaceKind: 'chat' | 'ledger' = chat ? 'chat' : 'ledger';
  const pull = vi.fn(async () => decodePage(pages.shift(), id));
  const lookup = { held: async () => undefined, fetch: async () => undefined };
  const options = {
    spaceId: id,
    store,
    views: new MemoryDerivedStore(),
    trust,
    certificates: { read: async () => [], save: async () => {} },
    begin: async () => ({ spaceKind, serverMembers: undefined, pull, lookup }),
    ownDevices: new Set<string>(),
    self: { userId: 'u_me', serverName: 'a.example' },
    uekSecret: new Uint8Array(32),
    openEvidence: async () => undefined,
    now: () => 5,
    progress: vi.fn<(event: ProgressEvent) => void>(),
    warn: vi.fn(),
    rejected: vi.fn(),
  } as const;
  async function run(before?: number) {
    await trust.pinSpaceKind(id, spaceKind);
    return pullLoop({ ...options, before });
  }
  return { ...options, pull, run };
}
it.each([null, page(0, true), page(3, false, 2), page(2, false, 2, 2), page(1, false, 2, 1)])(
  'bounds retries and isolates damage %j',
  async (bad) => {
    const o = setup(Array(4).fill(bad));
    const other = setup([page(1, false, 1)], false, spaceId.slice(0, -1) + '1');
    await Promise.all([o.run(), other.run()]);
    expect(o.pull).toHaveBeenCalledTimes(4);
    expect(o.warn).toHaveBeenCalledWith(expect.objectContaining({ code: 'W5', spaceId }));
    expect((await o.store.read(spaceId)).revision).toBe(0);
    expect((await other.store.read(other.spaceId)).cursor).toBe(1);
  },
);
it('retries from the same cursor and counts committed bad entries', async () => {
  const o = setup([page(2, true, 1, 2), null, { records: [null], nextSeq: 4, hasMore: false }]);
  await o.run();
  expect(o.pull.mock.calls).toEqual([0, 2, 2].map((since) => [{ since, limit: 500 }]));
  const data = await o.store.read(spaceId);
  expect(data.cursor).toBe(4);
  expect(data.rejected.size).toBe(3);
  const events = o.progress.mock.calls.map(([e]) =>
    'count' in e ? e.type + String(e.count) : e.type,
  );
  expect(events.join(' ')).toBe('reset start received2 checked2 received1 checked1 complete');
});
it('keeps chat history separate from forward catch-up', async () => {
  const o = setup(
    [page(9, true, 10, 9), page(11, false, 11), page(7, false, 8, 7), page(11, false)],
    true,
  );
  const first = await o.run();
  expect(first.before).toBe(9);
  await o.run(first.before);
  expect(o.pull.mock.calls).toEqual([
    [{ before: Number.MAX_SAFE_INTEGER, limit: 50 }],
    [{ since: 10, limit: 500 }],
    [{ before: 9, limit: 50 }],
    [{ since: 11, limit: 500 }],
  ]);
  expect((await o.store.read(spaceId)).cursor).toBe(11);
});

it('requires a pinned, matching kind before pulling', async () => {
  const o = setup([]);
  await expect(pullLoop(o)).rejects.toMatchObject({ failure: 'invalid_request' });
  await o.trust.pinSpaceKind(spaceId, 'chat');
  await expect(pullLoop(o)).rejects.toMatchObject({ failure: 'invalid_response' });
  expect(o.pull).not.toHaveBeenCalled();
  expect((await o.store.read(spaceId)).revision).toBe(0);
});
it.each([
  new RequestError('sync.pull', 'transport'),
  new RequestError('sync.pull', 'server', { status: 401 }),
])('propagates %s without page retries', async (error) => {
  const o = setup([]);
  o.pull.mockRejectedValueOnce(error);
  await expect(o.run()).rejects.toBe(error);
  expect(o.pull).toHaveBeenCalledTimes(1);
  expect((await o.store.read(spaceId)).revision).toBe(0);
});
it('surfaces a view key mismatch after mirror commit', async () => {
  const o = setup([page(1, false, 1), page(2, false, 2)]);
  await o.run();
  const error = new ViewError('key_mismatch');
  vi.spyOn(o.views, 'applyVerified').mockRejectedValueOnce(error);
  await expect(o.run()).rejects.toBe(error);
  expect((await o.store.read(spaceId)).cursor).toBe(2);
  expect(await o.views.read(spaceId)).toBeUndefined();
});
it('continues past a malformed backward tail and accepts zero at history end', async () => {
  const tail = { records: [{ seq: 10 }, null], nextSeq: 8, hasMore: true };
  const o = setup([tail, page(10, false), page(0, false), page(10, false)], true);
  const first = await o.run();
  expect(first.before).toBe(8);
  expect((await o.run(first.before)).before).toBeUndefined();
  expect(o.pull.mock.calls).toEqual([
    [{ before: Number.MAX_SAFE_INTEGER, limit: 50 }],
    [{ since: 10, limit: 500 }],
    [{ before: 8, limit: 50 }],
    [{ since: 10, limit: 500 }],
  ]);
  expect((await o.store.read(spaceId)).rejected.size).toBe(2);
});
it.each([true, false])('drops chat before on full pass, stale %s', async (stale) => {
  const o = setup([...(stale ? [] : [null, null]), page(3, true, 3), page(4, false, 4)], true);
  await o.store.transact(spaceId, (d) => {
    d.cursor = 12;
    d.syncedAt = stale ? null : 4;
  });
  o.progress.mockImplementation((e) => {
    if (e.type === 'checked') throw Error('stop');
  });
  await expect(o.run(9)).rejects.toThrow('stop');
  expect(o.pull.mock.calls).toEqual([
    ...(stale ? [] : Array(2).fill([{ before: 9, limit: 50 }])),
    [{ since: 0, limit: 500 }],
  ]);
  expect(await o.store.read(spaceId)).toMatchObject({ cursor: 12, syncedAt: null });
  o.progress.mockReset();
  await o.run(9);
  expect(o.pull).toHaveBeenLastCalledWith({ since: 0, limit: 500 });
  expect(await o.store.read(spaceId)).toMatchObject({ cursor: 12, syncedAt: 5 });
});
it.each([10, 11, 0])(
  'refuses a backward page whose cursor %i is not below its rows',
  async (next) => {
    const bad = { records: [{ seq: 10 }, null], nextSeq: next, hasMore: true };
    const o = setup([bad, bad, null, null], true);
    expect(await o.run()).toEqual({ complete: false, before: undefined });
    expect(o.pull).toHaveBeenCalledTimes(4);
    expect((await o.store.read(spaceId)).revision).toBe(0);
  },
);
