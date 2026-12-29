import type { ProgressEvent } from '../src/presentation/progress.js';
import { expect, it, vi } from 'vitest';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import { MemoryTrustStore } from '../src/local/trust-store.js';
import { MemoryDerivedStore } from '../src/sync/projection.js';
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
