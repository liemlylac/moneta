import { expect, it, vi } from 'vitest';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import { MemoryDerivedStore, ViewError, readCurrentView } from '../src/sync/projection.js';
import { createRebuilder } from '../src/sync/rebuild.js';

const space = '01890a5d-ac96-774b-bcce-b302499b0001';
const other = '01890a5d-ac96-774b-bcce-b302499b0002';
function setup() {
  const store = new MemoryLocalStore(),
    views = new MemoryDerivedStore();
  const context = vi.fn(() => ({
    store,
    spaceKind: 'ledger' as const,
    self: { userId: 'u_alice', serverName: 'a.example' },
    lookup: { held: async () => undefined, fetch: async () => undefined },
    ownDevices: new Set<string>(),
    uekSecret: new Uint8Array(32),
    now: 0,
  }));
  return { store, views, context, rebuild: createRebuilder(views, context) };
}

it('rejects invalid space ids before touching storage', async () => {
  const { context, rebuild } = setup();
  await expect(rebuild('bad')).rejects.toMatchObject({ name: 'ZodError' });
  expect(context).not.toHaveBeenCalled();
});

it('retries a commit before staging and another inside replace, leaving the other space visible', async () => {
  const { store, views, rebuild } = setup();
  await rebuild(other);
  const untouched = await views.read(other);
  const unsubscribe = store.subscribe(() => {
    unsubscribe();
    void store.transact(space, () => {});
  });
  const replace = views.replaceSpace.bind(views);
  const spy = vi.spyOn(views, 'replaceSpace').mockImplementationOnce(async (id, view) => {
    expect(await readCurrentView(other, store, views)).toEqual(untouched);
    await store.transact(space, () => {});
    await replace(id, view);
  });
  await rebuild(space);
  expect(spy.mock.calls.map(([, v]) => v.revision)).toEqual([3, 5]);
  expect((await readCurrentView(space, store, views))?.revision).toBe(5);
  expect(await readCurrentView(other, store, views)).toEqual(untouched);
});

it('bounds refused swaps and invalidates only the failed space', async () => {
  const { views, rebuild } = setup();
  await rebuild(other);
  await rebuild(space);
  const replace = vi
    .spyOn(views, 'replaceSpace')
    .mockRejectedValue(new ViewError('stale_revision'));
  await expect(rebuild(space)).rejects.toMatchObject({ code: 'stale_revision' });
  expect(replace).toHaveBeenCalledTimes(3);
  expect(await views.read(space)).toBeUndefined();
  expect((await views.read(other))?.revision).toBe(1);
});

it('retries a mirror conflict but propagates storage failures immediately', async () => {
  const { store, views, rebuild } = setup();
  await rebuild(space);
  const transact = store.transact.bind(store);
  vi.spyOn(store, 'transact').mockImplementationOnce(async (id, fn, rev) => {
    await transact(id, () => {});
    return transact(id, fn, rev);
  });
  await rebuild(space);
  expect((await views.read(space))?.revision).toBe(3);
  const failure = new Error('storage');
  const read = vi.spyOn(store, 'read').mockRejectedValue(failure);
  await expect(rebuild(space)).rejects.toBe(failure);
  expect(read).toHaveBeenCalledTimes(1);
  expect(await views.read(space)).toBeUndefined();
});

it('does not advance the cursor when reusing a pull context', async () => {
  const { store, views, context } = setup();
  const rebuild = createRebuilder(views, () => ({ ...context(), cursor: 99 }));
  await rebuild(space);
  expect((await store.read(space)).cursor).toBe(0);
});
