import { expect, it } from 'vitest';
import type { StoredRecord } from '../src/local/local-store.js';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import type { VerifiedCopy } from '../src/sync/copy-judgments.js';
import * as P from '../src/sync/projection.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a000${String(n)}`;
const space = id(0),
  key = id(1);
const empty = (revision: number): P.SpaceView => ({
  revision,
  records: new Map(),
  members: [],
  newerFormat: new Set(),
  pendingGaps: new Set(),
});
function copy(version: number, deleted = false, device = 3): VerifiedCopy {
  const record = {
    spaceId: space,
    recordId: key,
    version,
    authorDeviceId: id(device),
    signature: new Uint8Array([version, device]),
  } as StoredRecord['record'];
  const payload = {
    kind: 'transaction',
    amount: version,
    currency: 'VND',
    occurredAt: 1,
    attachments: [],
  };
  const inner = { deleted, payload: deleted ? null : payload } as VerifiedCopy['inner'];
  return {
    record,
    inner,
    author: { userId: 'u_alice', serverName: 'a.example' },
    seq: version,
    updatedAt: version + 10,
  };
}

it('rejects older memory writes including a delayed projector without invalidation', async () => {
  const views = new P.MemoryDerivedStore();
  const mirror = new MemoryLocalStore();
  const held = empty(2);
  held.pendingGaps.add(key);
  await views.replaceSpace(id(2), empty(1));
  const high = views.replaceSpace(space, held);
  const stale = { name: 'ViewError', code: 'stale_revision' };
  await expect(views.replaceSpace(space, empty(1))).rejects.toMatchObject(stale);
  await high;
  await expect(
    views.applyVerified(space, { ...empty(1), put: [], remove: [] }),
  ).rejects.toMatchObject(stale);
  expect(await views.read(space)).toEqual(held);
  await expect(
    P.createProjector(mirror, views)(space, { revision: 1, changes: [] }),
  ).rejects.toMatchObject(stale);
  expect(await views.read(space)).toEqual(held);
  expect(await views.read(id(2))).toEqual(empty(1));
  await views.applyVerified(space, { ...empty(2), put: [], remove: [] });
  expect(await views.read(space)).toEqual(empty(2));
});

it('uses strict LWW order, stops at deletion and removes rows absent from fresh judgments', async () => {
  const mirror = new MemoryLocalStore(),
    views = new P.MemoryDerivedStore();
  const publish = P.createProjector(mirror, views);
  await views.replaceSpace(space, empty(0));
  const run = async (state: StoredRecord['state'], copies: VerifiedCopy[]) => {
    await mirror.transact(space, (draft) => {
      draft.winners.set(key, {
        state,
        record: copy(3).record,
        seq: 8,
        updatedAt: 9,
        receivedAt: 1,
        deletedAt: null,
        dirty: false,
      });
    });
    expect(await P.readCurrentView(space, mirror, views)).toBeUndefined();
    const { revision } = await mirror.read(space);
    const batch = { revision, changes: [], judged: new Map([[key, copies]]) };
    await publish(space, batch);
    return P.readCurrentView(space, mirror, views);
  };
  const older = [copy(2), copy(1)];
  const view = await run('pending_key', [
    copy(4),
    copy(3, false, 2),
    copy(3),
    copy(3, false, 4),
    ...older,
  ]);
  expect(view?.pendingGaps).toEqual(new Set([key]));
  expect(view?.records.get(key)).toMatchObject({
    authorDeviceId: id(4),
    version: 3,
    seq: 3,
    serverTime: 13,
  });
  expect((await run('pending_key', []))?.records.size).toBe(0);
  expect((await run('newer_format', older))?.records.get(key)?.version).toBe(2);
  expect((await run('newer_format', [copy(2, true), copy(1)]))?.records.size).toBe(0);
  expect((await run('verified', [copy(3, true), ...older]))?.records.size).toBe(0);
  expect((await run('verified', [copy(3), ...older]))?.records.get(key)?.seq).toBe(8);
  expect((await run('hidden', older))?.records.size).toBe(0);
});
