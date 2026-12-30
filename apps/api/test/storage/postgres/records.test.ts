import pg from 'pg';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createStorage, spaceId, type StorageHandle } from '../../../src/storage/index.js';
import { createRecords } from '../../../src/storage/postgres/records.js';
import { recordsSuite } from '../conformance/records.js';
import { createDatabase, dropDatabase, testStorage } from './test-config.js';

let name: string;
let base: StorageHandle;
let pool: pg.Pool;
const cleanup: (() => Promise<void>)[] = [];
beforeAll(async () => {
  name = await createDatabase();
  cleanup.unshift(() => dropDatabase(name));
  const config = testStorage(name);
  base = await createStorage(config, { roles: ['all'], mayMigrate: true });
  cleanup.unshift(() => base.close());
  pool = new pg.Pool({ ...config.postgres!, max: 1 });
  cleanup.unshift(() => pool.end());
});
afterAll(async () => {
  for (const dispose of cleanup) await dispose();
});
beforeEach(async () => {
  await pool.query('truncate records,record_stubs,push_refusals,transition_records,spaces');
});

recordsSuite(() => ({
  records: base.storage.records,
  async reopen() {
    const handle = await createStorage(testStorage(name), { roles: ['all'], mayMigrate: false });
    cleanup.unshift(() => handle.close());
    return handle.storage.records;
  },
}));

const uuid = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const id = spaceId(uuid(1));
const create = { kind: 'ledger' } as const;
const bytes = (n: number) => Buffer.alloc(n).toString('base64url');
function item(n: number) {
  return {
    store: 'normal',
    deleted: false,
    envelope: {
      recordId: uuid(n),
      spaceId: id,
      authorDeviceId: uuid(2),
      devSeq: n,
      version: 1,
      epoch: 0,
      schemaVersion: 1,
      format: 1,
      nonce: bytes(24),
      prevHash: bytes(32),
      signature: bytes(64),
      ciphertext: bytes(272),
    },
  } as const;
}

it('uses the same statement count for one and 500 new records', async () => {
  const records = createRecords(pool);
  await records.commit(id, { expectedRevision: 0, create, items: [item(1)] });
  const client = await pool.connect();
  const spy = vi.spyOn(client, 'query');
  client.release();
  try {
    const count = async (n: number, start: number) => {
      spy.mockClear();
      const items = Array.from({ length: n }, (_, i) => item(start + i));
      expect(await records.commit(id, { expectedRevision: 1, items })).toMatchObject({
        status: 'committed',
        results: items.map((_, i) => ({ outcome: 'row', seq: start + i })),
      });
      return spy.mock.calls.length;
    };
    const single = await count(1, 2);
    expect(single).toBeGreaterThan(2);
    expect(await count(500, 3)).toBe(single);
  } finally {
    spy.mockRestore();
  }
});

it('rolls back allocation and genesis on a device counter unique violation', async () => {
  const records = createRecords(pool);
  const batch = { expectedRevision: 0, create, items: [item(1)] };
  await pool.query(`create function reject_insert() returns trigger language plpgsql as $$
    begin raise unique_violation using constraint='records_space_dev_seq'; end $$;
    create trigger fail_write before insert on records for each row execute function reject_insert()`);
  try {
    expect(await records.commit(id, batch)).toEqual({
      status: 'rejected',
      results: [{ recordId: uuid(1), outcome: 'refused', reason: 'conflict' }],
    });
    expect((await pool.query('select space_id from spaces')).rows).toEqual([]);
  } finally {
    await pool.query('drop trigger fail_write on records; drop function reject_insert()');
  }
  expect(await records.commit(id, batch)).toMatchObject({
    status: 'committed',
    results: [{ outcome: 'row', seq: 1 }],
  });
});

it('answers stale genesis retries and never silently drops a transition', async () => {
  const records = createRecords(pool);
  const batch = { expectedRevision: 0, create, items: [item(1)] };
  const first = await records.commit(id, batch);
  expect(await records.commit(id, batch)).toEqual(first);
  await expect(
    records.commit(id, {
      expectedRevision: 1,
      items: [item(2)],
      transition: { epoch: 0, members: [] },
    }),
  ).rejects.toMatchObject({ kind: 'unavailable' });
  expect((await records.readRange(id, 0, 5, 'asc')).map((e) => e.seq)).toEqual([1]);
});

it('purges multiple batches with their refusals and retains the counter', async () => {
  const records = createRecords(pool);
  await records.commit(id, { expectedRevision: 0, create, items: [item(1)] });
  for (const start of [2, 302]) {
    const items = Array.from({ length: 300 }, (_, i) => ({
      ...item(i + start),
      store: 'stub_only' as const,
      reason: 'forbidden',
    }));
    await records.commit(id, { expectedRevision: 1, items });
  }
  expect(await records.purgeBefore(id, Date.now() + 1000)).toBe(600);
  expect((await pool.query('select record_id from push_refusals')).rows).toEqual([]);
  expect(await records.commit(id, { expectedRevision: 1, items: [item(2)] })).toMatchObject({
    results: [{ outcome: 'row', seq: 602 }],
  });
});

it('uses both space sequence indexes for forward and backward reads', async () => {
  const header = `space_id,record_id,seq,epoch,schema_version,format,author_device_id,version,dev_seq,prev_hash,nonce,signature`;
  for (const space of [id, uuid(2), uuid(3)]) {
    await pool.query('insert into spaces (space_id,kind,revision,next_seq) values ($1,$2,1,4001)', [
      space,
      'ledger',
    ]);
    for (const stub of [false, true]) {
      const target = stub ? 'record_stubs' : 'records';
      const extra = stub ? 'ciphertext_hash,superseded_at' : 'ciphertext,updated_at';
      await pool.query(
        `insert into ${target} (${header},${extra})
        select $1,('00000000-0000-7000-8000-' || lpad(i::text,12,'0'))::uuid,
        i,0,1,1,$2,1,i,$3,$4,$5,$6,now() from generate_series($7::int,4000,2) as g(i)`,
        [
          space,
          uuid(1),
          Buffer.alloc(32),
          Buffer.alloc(24),
          Buffer.alloc(64),
          Buffer.alloc(stub ? 32 : 272),
          stub ? 2 : 1,
        ],
      );
    }
  }
  await pool.query('analyze records; analyze record_stubs; set enable_seqscan=off');
  try {
    for (const direction of ['asc', 'desc'] as const) {
      const spy = vi.spyOn(pool, 'query');
      let call: unknown;
      try {
        const page = await createRecords(pool).readRange(id, 2000, 5, direction);
        expect(page.map((e) => e.seq)).toEqual(
          direction === 'asc' ? [2001, 2002, 2003, 2004, 2005] : [1999, 1998, 1997, 1996, 1995],
        );
        call = spy.mock.calls[0];
      } finally {
        spy.mockRestore();
      }
      const [sql, params] = call as [string, unknown[]];
      const result = await pool.query<{ 'QUERY PLAN': string }>('explain ' + sql, params);
      const plan = result.rows.map((r) => r['QUERY PLAN']).join('\n');
      for (const table of ['records', 'record_stubs']) {
        expect(plan).toContain(
          `Index Scan ${direction === 'desc' ? 'Backward ' : ''}using ${table}_space_seq on ${table}`,
        );
        expect(plan).not.toContain('Seq Scan on ' + table);
      }
    }
  } finally {
    await pool.query('reset enable_seqscan');
  }
});
