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
