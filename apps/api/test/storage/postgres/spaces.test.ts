import pg from 'pg';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  createStorage,
  spaceId,
  userId,
  serverName,
  type StorageHandle,
} from '../../../src/storage/index.js';
import { createRecords } from '../../../src/storage/postgres/records.js';
import { item, spacesSuite } from '../conformance/spaces.js';
import { createDatabase, dropDatabase, testStorage } from './test-config.js';

let base: StorageHandle;
let pool: pg.Pool;
const cleanup: (() => Promise<void>)[] = [];
beforeAll(async () => {
  const name = await createDatabase();
  cleanup.unshift(() => dropDatabase(name));
  const config = testStorage(name);
  base = await createStorage(config, { roles: ['all'], mayMigrate: true });
  cleanup.unshift(() => base.close());
  pool = new pg.Pool({ ...config.postgres!, max: 4 });
  cleanup.unshift(() => pool.end());
});
afterAll(async () => {
  for (const dispose of cleanup) await dispose();
});
beforeEach(async () => {
  await pool.query(
    'truncate records,record_stubs,push_refusals,transition_records,spaces,space_members,space_outbox',
  );
});

spacesSuite((onStep) => ({ ...base.storage, records: createRecords(pool, onStep) }));

const id = spaceId(item(1).envelope.spaceId);
const member = (letter: string) => ({
  userId: userId('u_' + letter.repeat(25) + 'a'),
  serverName: serverName('a.example.com'),
  role: 'admin' as const,
});
const alice = member('a');
const bob = member('b');
const genesis = {
  expectedRevision: 0,
  create: { kind: 'ledger' },
  items: [item(1)],
  transition: { epoch: 0, members: [bob, alice] },
} as const;
const removal = {
  expectedRevision: 1,
  items: [item(2, 1)],
  transition: { epoch: 1, members: [alice] },
};

it('keeps genesis, competitor and both parts of a mixed retry immutable', async () => {
  const { records, spaces } = base.storage;
  await records.commit(id, genesis);
  await records.commit(id, removal);
  await records.commit(id, { expectedRevision: 2, items: [item(3, 1)] });
  const competitor = {
    expectedRevision: 2,
    items: [item(3, 1), item(4, 1)],
    transition: { epoch: 1, members: [bob] },
  };
  expect((await records.commit(id, competitor)).status).toBe('committed');
  const before = await records.readRange(id, 0, 10, 'asc');
  const items = [1, 2, 3, 4].map((n) => {
    const update = item(n + 4, 1);
    update.envelope.recordId = item(n).envelope.recordId;
    update.envelope.version = 2;
    return update;
  });
  expect(await records.commit(id, { expectedRevision: 2, items })).toEqual({
    status: 'committed',
    results: items.map(({ envelope }) => ({
      recordId: envelope.recordId,
      outcome: 'refused',
      reason: 'conflict',
    })),
  });
  expect(await records.readRange(id, 0, 10, 'asc')).toEqual(before);
  expect(await spaces.get(id)).toMatchObject({ revision: 2, members: [alice] });
});

it('shows the old snapshot during removal and refuses the competing ordinary push', async () => {
  const { records, spaces } = base.storage;
  await records.commit(id, genesis);
  const paused = signal();
  const resume = signal();
  const writer = createRecords(pool, (step) => {
    if (step === 'before_outbox') {
      paused.resolve();
      return resume.promise;
    }
  });
  const changing = writer.commit(id, removal);
  await Promise.race([paused.promise, changing]);
  const push = records.commit(id, { expectedRevision: 1, items: [item(3)] });
  try {
    expect(await spaces.get(id)).toEqual({
      kind: 'ledger',
      revision: 1,
      epoch: 0,
      members: [bob, alice],
    });
  } finally {
    resume.resolve();
  }
  expect((await changing).status).toBe('committed');
  expect(await push).toEqual({ status: 'stale', revision: 2 });
  expect(await spaces.get(id)).toMatchObject({ revision: 2, epoch: 1, members: [alice] });
  expect((await records.readRange(id, 0, 10, 'asc')).map((r) => r.recordId)).toEqual([
    item(1).envelope.recordId,
    item(2).envelope.recordId,
  ]);
});

it('rolls back even the first event when the second append fails, then retries from seq 1', async () => {
  const { records, spaces, outbox } = base.storage;
  await pool.query(
    `alter table space_outbox add constraint reject_alice check (payload->>'userId' <> '${alice.userId}')`,
  );
  try {
    await expect(records.commit(id, genesis)).rejects.toMatchObject({ kind: 'unavailable' });
  } finally {
    await pool.query('alter table space_outbox drop constraint reject_alice');
  }
  expect(await spaces.get(id)).toBeUndefined();
  expect(await records.readRange(id, 0, 10, 'asc')).toEqual([]);
  expect(await outbox.listPending(10)).toEqual([]);
  for (const table of ['space_members', 'transition_records'])
    expect((await pool.query('select * from ' + table)).rows).toEqual([]);
  expect(await records.commit(id, genesis)).toMatchObject({
    status: 'committed',
    results: [{ seq: 1, outcome: 'row' }],
  });
  const events = await outbox.claim({ kind: 'space', key: id }, 10, 60000);
  expect(events.map((e) => e.payload)).toEqual(expect.arrayContaining([alice, bob]));
  expect(events).toHaveLength(2);
});

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it('isolates identically numbered records and members of a second space without genesis', async () => {
  const { records, spaces } = base.storage;
  const other = spaceId('00000000-0000-7000-8000-000000000002');
  const copy = item(1);
  copy.envelope.spaceId = other;
  await records.commit(other, { expectedRevision: 0, create: { kind: 'personal' }, items: [copy] });
  await records.commit(id, genesis);
  await records.commit(id, removal);
  expect(await spaces.get(other)).toEqual({ kind: 'personal', revision: 1, members: [] });
  expect(
    await records.commit(other, {
      expectedRevision: 1,
      items: [
        {
          ...copy,
          envelope: { ...copy.envelope, devSeq: 2, epoch: 1, recordId: item(2).envelope.recordId },
        },
      ],
      transition: removal.transition,
    }),
  ).toMatchObject({ status: 'rejected' });
  expect(await spaces.get(other)).toEqual({ kind: 'personal', revision: 1, members: [] });
  expect(await spaces.get(id)).toMatchObject({ members: [alice] });
});
