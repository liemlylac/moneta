import { afterEach, beforeEach, expect, it, expectTypeOf } from 'vitest';
import type { DerivedStore, SpaceView, ViewEntry } from '../src/sync/projection.js';
import { SqliteDerivedStore } from '../src/sync/sqlite-views.js';
import { openNodeSqlite } from './support/node-sqlite.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a000${String(n)}`;
const [space, other, a, b, c, d, e] = [id(0), id(1), id(2), id(3), id(4), id(5), id(6)];
const author = { userId: 'u_abc', serverName: 'example.com' };
const make = (recordId: string, payload: ViewEntry['payload']): ViewEntry => ({
  ...{ recordId, payload, author, authorDeviceId: id(9) },
  ...{ version: 1, seq: null, serverTime: null },
});
const money = { kind: 'transaction', currency: 'USD', occurredAt: 1 } as const;
const tx = make(a, {
  ...money,
  ...{ attachments: [], amount: Number.MAX_SAFE_INTEGER, merchant: "O'Brien", note: 'old note' },
});
const msg = make(b, { kind: 'message', body: 'hello there', sentAt: 1, attachments: [] });
const view = (...entries: ViewEntry[]): SpaceView => ({
  revision: 1,
  records: new Map(entries.map((entry) => [entry.recordId, entry])),
  members: [{ ...author, role: 'admin', historyFrom: 2 }],
  newerFormat: new Set([a]),
  pendingGaps: new Set([b]),
});
let db: ReturnType<typeof openNodeSqlite>;
let store: SqliteDerivedStore;
beforeEach(async () => {
  db = openNodeSqlite(':memory:');
  store = await SqliteDerivedStore.open(db);
});
afterEach(() => {
  db.close();
});

it('implements the port, indexes config and exact integers, and updates both FTS indexes', async () => {
  expectTypeOf<SqliteDerivedStore>().toExtend<DerivedStore>();
  const built = view(
    tx,
    msg,
    make(c, { kind: 'wallet_meta', name: 'Home', baseCurrency: 'USD' }),
    make(d, { kind: 'category', name: 'Food' }),
    make(e, { kind: 'budget', amount: 7, currency: 'USD', period: 'weekly', categoryId: d }),
  );
  await store.replaceSpace(space, built);
  await store.replaceSpace(other, view(tx));
  expect(await store.read(space)).toEqual(built);
  for (const table of ['members', 'wallet_meta', 'category', 'budget'])
    expect(db.db.prepare(`SELECT * FROM ${table} WHERE space_id = ?`).all(space)).toHaveLength(1);
  expect(db.db.prepare('SELECT amount FROM tx WHERE space_id = ?').get(space)?.amount).toBe(
    Number.MAX_SAFE_INTEGER,
  );
  expect(await store.search(space, "O'Brien")).toEqual([a]);
  expect(await store.search(space, 'hello')).toEqual([b]);
  expect(await store.search(space, '')).toEqual([]);
  const edited = { ...tx, payload: { ...tx.payload, note: 'new' } } as ViewEntry;
  await store.applyVerified(space, { ...built, revision: 2, put: [edited], remove: [b] });
  expect(await store.search(space, 'old')).toEqual([]);
  expect(await store.search(space, 'hello')).toEqual([]);
  expect(await store.search(space, 'new')).toEqual([a]);
  expect(await store.search(other, 'old')).toEqual([a]);
  const members = db.db.prepare('SELECT * FROM members WHERE space_id = ?').all(space);
  const later = {
    ...{ revision: 2, put: [], remove: [] },
    ...{ newerFormat: built.newerFormat, pendingGaps: built.pendingGaps },
  };
  await expect(store.applyVerified(space, { ...later, revision: 1 })).rejects.toThrow(
    'stale_revision',
  );
  await store.applyVerified(space, later);
  expect(await store.read(space)).toMatchObject({ revision: 2, members: built.members });
  expect(db.db.prepare('SELECT * FROM members WHERE space_id = ?').all(space)).toEqual(members);
  await store.invalidate(space);
  expect(await store.read(space)).toBeUndefined();
  expect(await store.read(other)).toEqual(view(tx));
});

it('invalidates a failed swap, including a failure after inserting valid rows', async () => {
  const update = { ...view(), put: [tx], remove: [] };
  await expect(store.applyVerified(space, update)).rejects.toThrow('not_built');
  await expect(
    store.replaceSpace(space, { ...view(), records: new Map([[b, tx]]) }),
  ).rejects.toThrow('key_mismatch');
  expect(await store.read(space)).toBeUndefined();
  expect(db.db.prepare('SELECT * FROM tx').all()).toEqual([]);
  await store.replaceSpace(space, view(tx));
  const bad = make(b, { ...money, attachments: [], amount: 1.5 });
  await expect(store.replaceSpace(space, view(tx, bad))).rejects.toThrow();
  expect(await store.read(space)).toBeUndefined();
  expect(await store.search(space, 'old')).toEqual([]);
  expect(db.db.prepare('SELECT * FROM tx').all()).toEqual([]);
  await expect(store.applyVerified(space, { ...view(), put: [tx], remove: [] })).rejects.toThrow(
    'not_built',
  );
  await store.replaceSpace(space, view(tx));
  await expect(
    store.applyVerified(space, { ...view(), put: [bad], remove: [a] }),
  ).rejects.toThrow();
  expect(await store.read(space)).toBeUndefined();
  await store.replaceSpace(space, view(tx));
  db.db.exec(
    "CREATE TRIGGER fail_delete BEFORE DELETE ON tx BEGIN SELECT RAISE(ABORT, 'failure'); END",
  );
  await expect(store.replaceSpace(space, view())).rejects.toThrow('invalidation failed');
  expect(await store.read(space)).toBeUndefined();
  expect(await store.search(space, 'old')).toEqual([]);
  // The cleanup also fails, so inspect the original guard error in the aggregate.
  await expect(store.applyVerified(space, { ...update, put: [] })).rejects.toMatchObject({
    errors: [expect.objectContaining({ code: 'not_built' }), expect.any(Error)],
  });
  expect(await store.read(space)).toBeUndefined();
  db.db.exec('DROP TRIGGER fail_delete');
  await store.replaceSpace(space, view(tx));
  expect(await store.read(space)).toEqual(view(tx));
  await expect(SqliteDerivedStore.open(db)).rejects.toThrow();
});
