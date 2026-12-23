import { expect, it } from 'vitest';
import { serverName, spaceId, userId } from '../../src/storage/keys.js';
import { createMemoryStorage } from '../../src/storage/memory/index.js';
import { createMemoryRecords } from '../../src/storage/memory/records.js';
import { item, spacesSuite } from './conformance/spaces.js';

spacesSuite((onStep) => createMemoryStorage({ onStep }).storage);

const space = spaceId('00000000-0000-7000-8000-000000000001');
const alice = {
  userId: userId('u_' + 'a'.repeat(26)),
  serverName: serverName('a.example.com'),
  role: 'admin',
} as const;

it('refuses to apply member changes without an outbox writer', async () => {
  const states = new Map();
  const records = createMemoryRecords({ states })();
  await expect(
    records.commit(space, {
      expectedRevision: 0,
      create: { kind: 'chat' },
      items: [item(1)],
      transition: { epoch: 0, members: [alice] },
    }),
  ).rejects.toMatchObject({ kind: 'unavailable' });
  expect(states.size).toBe(0);
  expect(await records.readRange(space, 0, 10, 'asc')).toEqual([]);
});

it('discards the first staged outbox append when the second rejects', async () => {
  let appends = 0;
  const { storage } = createMemoryStorage({
    async onAppend() {
      if (++appends !== 2) return;
      expect(await snapshot()).toEqual(before);
      throw new Error('second append failed');
    },
  });
  const { records, spaces, outbox } = storage;
  const partition = { kind: 'space', key: space } as const;
  const snapshot = async () => ({
    space: await spaces.get(space),
    rows: await records.readRange(space, 0, 10, 'asc'),
    stubs: await records.getStubs(space, [item(1).envelope.recordId]),
    pending: await outbox.listPending(10),
    events: await outbox.claim(partition, 10, 1_000),
  });
  const before = await snapshot();
  const push = () =>
    records.commit(space, {
      expectedRevision: 0,
      create: { kind: 'chat' },
      items: [item(1)],
      transition: {
        epoch: 0,
        members: [alice, { ...alice, serverName: serverName('b.example.com') }],
      },
    });
  await expect(push()).rejects.toThrow('second append failed');
  expect(appends).toBe(2);
  expect(await snapshot()).toEqual(before);
  expect(await push()).toMatchObject({ status: 'committed', results: [{ seq: 1 }] });
  const after = await snapshot();
  expect(after.space).toMatchObject({ revision: 1, epoch: 0 });
  expect(after.rows).toMatchObject([{ ...item(1).envelope, seq: 1 }]);
  expect(after.events.map(({ id, payload }) => [id.localId, payload])).toEqual([
    ['1', alice],
    ['2', { ...alice, serverName: 'b.example.com' }],
  ]);
});
