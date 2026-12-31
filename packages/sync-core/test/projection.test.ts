import { beforeEach, expect, it } from 'vitest';
import type { SpaceData, StoredRecord } from '../src/local/local-store.js';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import type { VerifiedCopy } from '../src/sync/copy-judgments.js';
import * as P from '../src/sync/projection.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a000${String(n)}`;
const [SPACE, OTHER, A, B, C] = [id(0), id(1), id(2), id(3), id(4)];
const author = { userId: 'u_abc', serverName: 'example.com' };
const money = { kind: 'transaction', amount: 5, currency: 'USD', occurredAt: 1 } as const;
const tx = (note: string) => ({ ...money, note, attachments: [] });
const envelope = (recordId: string, version = 1) =>
  ({
    ...{ spaceId: SPACE, recordId, version, authorDeviceId: id(9) },
    signature: new Uint8Array([Number(recordId.at(-1)), version]),
  }) as StoredRecord['record'];
const change = (record: StoredRecord['record'], payload: unknown) => {
  const inner = { payload, deleted: payload === null } as P.VerifiedChange['inner'];
  return { record, author, inner };
};
let mirror: MemoryLocalStore;
beforeEach(() => (mirror = new MemoryLocalStore()));
const commit = async (recordId: string, version: number, over: Partial<StoredRecord> = {}) => {
  const record = envelope(recordId, version);
  const times = { updatedAt: 1, deletedAt: null, receivedAt: 1 };
  const winner = { record, seq: 1, state: 'verified', dirty: false, ...times, ...over } as const;
  await mirror.transact(SPACE, (draft) => void draft.winners.set(recordId, winner));
  return record;
};
const empty = (): P.SpaceView => ({
  ...{ revision: 0, records: new Map(), members: [] },
  ...{ newerFormat: new Set<string>(), pendingGaps: new Set<string>() },
});
const entry: P.ViewEntry = {
  ...{ recordId: A, version: 1, authorDeviceId: id(9), author },
  ...{ seq: null, serverTime: null, payload: tx('a') },
};

it('validates entries, keys and members, and writes all or nothing', async () => {
  const views = new P.MemoryDerivedStore();
  const update = { ...empty(), revision: 1, put: [entry], remove: [] };
  await expect(views.applyVerified(SPACE, update)).rejects.toEqual(new P.ViewError('not_built'));
  for (const amount of [1.5, Number.MAX_SAFE_INTEGER + 1])
    expect(P.ViewEntry.safeParse({ ...entry, payload: { ...money, amount } }).success).toBe(false);
  const miskeyed = { ...empty(), records: new Map([[B, entry]]) };
  await expect(views.replaceSpace(SPACE, miskeyed)).rejects.toThrow('key_mismatch');
  const float = { ...entry, payload: { ...tx('a'), amount: 1.5 } };
  const invalid = { ...empty(), records: new Map([[A, float]]) };
  await expect(views.replaceSpace(SPACE, invalid)).rejects.toThrow('amount');
  const stranger = [{ ...author, role: 'owner' as 'admin' }];
  await expect(views.replaceSpace(SPACE, { ...empty(), members: stranger })).rejects.toThrow();
  expect(await views.read(SPACE)).toBeUndefined();
  await views.replaceSpace(SPACE, empty());
  await views.replaceSpace(OTHER, empty());
  const bad = { ...entry, recordId: 'x' };
  await expect(views.applyVerified(SPACE, { ...update, put: [entry, bad] })).rejects.toThrow();
  const members = [{ ...author, role: 'owner' as 'admin' }];
  await expect(views.applyVerified(SPACE, { ...update, members })).rejects.toThrow('role');
  expect(await views.read(SPACE)).toEqual(empty());
  await views.applyVerified(SPACE, { ...update, members: [{ ...author, role: 'admin' }] });
  (await views.read(SPACE))?.records.clear();
  const later = { ...update, put: [], members: undefined };
  await expect(views.applyVerified(SPACE, { ...later, revision: 0 })).rejects.toThrow(
    'stale_revision',
  );
  await views.applyVerified(SPACE, later);
  const held = await views.read(SPACE);
  expect([held?.revision, held?.records.size, held?.members.length]).toEqual([1, 1, 1]);
  await views.invalidate(SPACE);
  expect([await views.read(SPACE), await views.read(OTHER)]).toEqual([undefined, empty()]);
});

it('takes only the committed verified copy of an indexed kind', async () => {
  const record = await commit(A, 2, { updatedAt: 1.5 });
  const space = await mirror.read(SPACE);
  expect(P.entriesOf(space, [change(record, tx('a'))])).toMatchObject([
    { version: 2, seq: 1, serverTime: null },
  ]);
  const unknown = [envelope(A, 1), envelope(B)].map((r) => change(r, tx('a')));
  const cross = change(record, { kind: 'checkpoint', floors: {} });
  expect(P.entriesOf(space, [...unknown, change(record, null), cross])).toEqual([]);
  await commit(A, 2, { state: 'hidden' });
  expect(P.entriesOf(await mirror.read(SPACE), [change(record, tx('a'))])).toEqual([]);
});

it('keeps the two marks apart', async () => {
  await commit(A, 2, { state: 'newer_format' });
  await commit(B, 1, { state: 'pending_key' });
  const space: SpaceData = await mirror.read(SPACE);
  space.deferred.push({ record: envelope(C, 2), seq: 3, receivedAt: 1 });
  expect(P.marksOf(space)).toEqual({ newerFormat: new Set([A]), pendingGaps: new Set([B, C]) });
});

it('keeps a row only behind its verified winner or a newer one that is not hidden', async () => {
  const views = new P.MemoryDerivedStore();
  const publish = P.createProjector(mirror, views);
  const revision = async () => (await mirror.read(SPACE)).revision;
  const run = async (...changes: P.VerifiedChange[]) =>
    publish(SPACE, { revision: await revision(), changes });
  const size = async () => (await views.read(SPACE))?.records.size;
  const marks = async () => {
    const view = await views.read(SPACE);
    return [[...(view?.newerFormat ?? [])], [...(view?.pendingGaps ?? [])]];
  };
  await views.replaceSpace(SPACE, empty());
  const record = await commit(A, 1);
  await run(change(record, tx('a')));
  for (const state of ['newer_format', 'pending_key', 'superseded'] as const) {
    await commit(A, 2, { state });
    const copy = { ...change(record, tx('a')), seq: 1, updatedAt: 1 } as VerifiedCopy;
    if (state === 'superseded') await run();
    else
      await publish(SPACE, {
        revision: await revision(),
        changes: [],
        judged: new Map([[A, [copy]]]),
      });
    expect(await size()).toBe(1);
    const [newer, pending] = [state === 'newer_format', state === 'pending_key'];
    expect(await marks()).toEqual([newer ? [A] : [], pending ? [A] : []]);
  }
  const members = [{ ...author, role: 'member' as const }];
  await publish(SPACE, { revision: await revision(), changes: [], members });
  expect(await views.read(SPACE)).toMatchObject({ revision: await revision(), members });
  await commit(A, 2, { state: 'hidden' });
  await run();
  expect(await size()).toBe(0);
  await run(change(await commit(A, 1), tx('a')));
  await commit(A, 1, { state: 'superseded' });
  await run();
  expect(await size()).toBe(0);
  await run(change(await commit(A, 1), tx('a')));
  await commit(A, 2);
  await run(); // the replacement was never published
  expect(await size()).toBe(0);
  await run(change(await commit(A, 3), tx('a')));
  await mirror.transact(SPACE, (draft) => void draft.winners.delete(A));
  await run();
  expect(await size()).toBe(0);
});

it('drops the view on failure and never applies an older snapshot last', async () => {
  const views = new P.MemoryDerivedStore();
  let release = () => {};
  let stalled: Promise<void> | undefined;
  const slow = {
    read: async (spaceId: string) => {
      const space = await mirror.read(spaceId);
      const wait = stalled;
      stalled = undefined;
      await wait;
      return space;
    },
  } as unknown as MemoryLocalStore;
  const publish = P.createProjector(slow, views);
  const run = (record: StoredRecord['record'], payload: unknown) =>
    publish(SPACE, { revision: 9, changes: [change(record, payload)] });
  await views.replaceSpace(SPACE, empty());
  await expect(run(await commit(A, 1), { ...tx('a'), amount: 1.5 })).rejects.toThrow('amount');
  expect(await views.read(SPACE)).toBeUndefined();
  await expect(run(envelope(A), tx('a'))).rejects.toThrow('not_built');
  await views.replaceSpace(SPACE, empty());
  stalled = new Promise((resolve) => (release = resolve));
  const first = run(await commit(A, 1), tx('old'));
  await new Promise((resolve) => setTimeout(resolve));
  const second = run(await commit(A, 2), tx('new'));
  await new Promise((resolve) => setTimeout(resolve));
  release();
  await Promise.all([first, second]);
  expect((await views.read(SPACE))?.records.get(A)?.payload).toMatchObject({ note: 'new' });
});

it('badges a message only past ten minutes from the server hint', () => {
  const message = (sentAt: number, serverTime: number | null) => {
    const text = { kind: 'message', body: 'hi', sentAt } as const;
    const payload = { ...text, attachments: [] };
    const records = new Map([[A, { ...entry, serverTime, payload }]]);
    return P.timeWarnings(SPACE, { ...empty(), records }).map((w) => w.code);
  };
  const edge = 600_000;
  expect([message(edge, 0), message(0, edge), message(9e9, null)]).toEqual([[], [], []]);
  expect([message(edge + 1, 0), message(0, edge + 1)]).toEqual([['W13'], ['W13']]);
  expect(P.timeWarnings(SPACE, { ...empty(), records: new Map([[A, entry]]) })).toEqual([]);
});
