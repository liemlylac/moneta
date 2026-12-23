import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { localStoreConformance } from '../src/local/conformance.js';
import type { QueuedCopy, SpaceData } from '../src/local/local-store.js';
import { clearResyncCursor } from '../src/local/mirror-ddl.js';
import { trustStoreConformance } from '../src/local/trust-conformance.js';
import { migrateMirror, SqliteLocalStore, SqliteTrustStore } from '../src/sync/sqlite-mirror.js';
import { openNodeSqlite } from './support/node-sqlite.js';

const dir = mkdtempSync(join(tmpdir(), 'moneta-mirror-'));
const handles = new Set<ReturnType<typeof openNodeSqlite>>();
let files = 0;
const newPath = () => join(dir, `${String((files += 1))}.db`);
async function open(path: string, busyMs?: number) {
  const handle = openNodeSqlite(path, busyMs);
  handles.add(handle);
  await migrateMirror(handle);
  const [local, trust] = [new SqliteLocalStore(handle), new SqliteTrustStore(handle)];
  return { handle, local, trust };
}
const shut = (handle: ReturnType<typeof openNodeSqlite>) => {
  handles.delete(handle);
  handle.close();
};
afterAll(() => {
  for (const handle of handles) handle.close();
  rmSync(dir, { recursive: true, force: true });
});

localStoreConformance('sqlite file', async () => {
  const path = newPath();
  const first = await open(path);
  return {
    store: first.local,
    reopen: async () => {
      shut(first.handle);
      return (await open(path)).local;
    },
  };
});

const SPACE = '01938c2a-0000-7000-8000-0000000000e1';
const ID = '01938c2a-0000-7000-8000-0000000000d1';

// Every reopen follows a full resync clear: trust must survive it.
trustStoreConformance('sqlite file', async () => {
  const path = newPath();
  const first = await open(path);
  return {
    store: first.trust,
    reopen: async () => {
      // The first handle stays open: the suite goes on using the first store.
      clearResyncCursor(first.handle.db, SPACE);
      return (await open(path)).trust;
    },
  };
});

const bytes = (fill: number, length = 32) => new Uint8Array(length).fill(fill);
const record = (version: number) => ({
  ...{ spaceId: SPACE, recordId: ID, authorDeviceId: ID, version, epoch: 0 },
  ...{ schemaVersion: 1, format: 1, devSeq: version, prevHash: bytes(0) },
  ...{ nonce: bytes(1, 24), ciphertext: bytes(2, 272), signature: bytes(3, 64) },
});
const queued = (version: number): QueuedCopy => ({
  ...{ record: record(version), deleted: false, batchId: null, queuedAt: 1 },
  ...{ attempts: 0, notBefore: 0, redoneAt: [], receipt: null },
});
const push =
  (...versions: number[]) =>
  (d: SpaceData) => {
    d.queue.push(...versions.map(queued));
  };
const versions = (d: SpaceData) => d.queue.map((q) => q.record.version);
const times = { updatedAt: -5, deletedAt: 9, receivedAt: 1 };

describe('SqliteLocalStore', () => {
  it('keeps queue order and metadata through changes, removals and reopen', async () => {
    const path = newPath();
    const first = await open(path);
    await first.local.transact(SPACE, push(1, 2, 3));
    await first.local.transact(SPACE, (d) => {
      Object.assign(d.queue[1] as QueuedCopy, {
        ...{ deleted: true, batchId: 'b1', attempts: 2, notBefore: 50, redoneAt: [3, 4] },
        receipt: { outcome: 'refused', seq: null, reason: 'conflict' },
      });
    });
    shut(first.handle);

    const second = await open(path);
    const held = await second.local.read(SPACE);
    expect(versions(held)).toEqual([1, 2, 3]);
    expect(held.queue[1]).toEqual({
      ...queued(2),
      ...{ deleted: true, batchId: 'b1', attempts: 2, notBefore: 50, redoneAt: [3, 4] },
      receipt: { outcome: 'refused', seq: null, reason: 'conflict' },
    });
    await second.local.transact(SPACE, (d) => {
      d.queue.splice(0, 1);
      d.queue.push(queued(4));
    });
    expect(versions(await second.local.read(SPACE))).toEqual([2, 3, 4]);
  });

  it('removes map entries, and leaves unchanged rows in place', async () => {
    const { local, handle } = await open(newPath());
    await local.transact(SPACE, (d) => {
      d.winners.set(ID, { record: record(1), seq: 1, state: 'hidden', dirty: false, ...times });
      const none = { seq: null, recordId: null, authorDeviceId: null };
      d.rejected.set('k', { ...none, reason: 'malformed', receivedAt: 1 });
      d.queue.push(queued(1));
      d.badges.push({ recordId: ID, version: 1, authorDeviceId: ID, devSeq: 1 });
    });
    const rowIds = () =>
      ['records_enc', 'sync_queue'].map((t) => handle.db.prepare(`SELECT rowid FROM ${t}`).all());
    const before = rowIds();
    await local.transact(SPACE, (d) => (d.cursor = 3));
    expect(rowIds()).toEqual(before);
    await local.transact(SPACE, (d) => {
      d.winners.clear();
      d.rejected.clear();
      d.badges.length = 0;
    });
    const held = await local.read(SPACE);
    expect([held.winners.size, held.rejected.size, held.badges.length]).toEqual([0, 0, 0]);
  });

  it('rolls back a page that fails partway through the writes', async () => {
    const { local } = await open(newPath());
    await local.transact(SPACE, push(1));
    const page = local.transact(SPACE, (d) => {
      d.cursor = 8;
      d.winners.set(ID, { record: record(1), seq: 1, state: 'verified', dirty: false, ...times });
      // Passes checkCommit, breaks the DDL after the winner was already written.
      d.evidence.push({ kind: 'record', record: record(1), seq: 0, receivedAt: 1 });
    });
    await expect(page).rejects.toThrow('constraint');
    expect(await local.read(SPACE)).toMatchObject({ revision: 1, cursor: 0, evidence: [] });
    expect((await local.read(SPACE)).winners.size).toBe(0);
  });

  it.each<[string, (d: SpaceData) => void]>([
    ['a short signature', (d) => d.queue.push(queued(1), shortSignature())],
    [
      'free text as a receipt reason',
      (d) => {
        d.queue.push({ ...queued(1), receipt: { outcome: 'x', seq: null, reason: 'No way!' } });
      },
    ],
    [
      'a mistyped field',
      (d) => d.queue.push({ ...queued(1), record: { ...record(1), format: 1.5 } }),
    ],
  ])('refuses %s', async (_, change) => {
    const { local } = await open(newPath());
    await expect(local.transact(SPACE, change)).rejects.toThrow();
    expect((await local.read(SPACE)).queue).toEqual([]);
  });

  it('serializes two handles and refuses a stale revision from the other one', async () => {
    const path = newPath();
    const [a, b] = [await open(path), await open(path)];
    const bump = (d: SpaceData) => (d.cursor += 1);
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).local.transact(SPACE, bump)),
    );
    const { revision, cursor } = await a.local.read(SPACE);
    expect([revision, cursor]).toEqual([20, 20]);
    const race = await Promise.allSettled([
      a.local.transact(SPACE, push(1), 20),
      b.local.transact(SPACE, push(2), 20),
    ]);
    expect(race.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(versions(await b.local.read(SPACE))).toEqual([1]);
  });

  it('fails without writing while another connection holds the write lock', async () => {
    const path = newPath();
    const [a, b] = [await open(path), await open(path, 0)];
    a.handle.db.exec('BEGIN IMMEDIATE');
    await expect(b.local.transact(SPACE, push(1))).rejects.toThrow('locked');
    a.handle.db.exec('COMMIT');
    await b.local.transact(SPACE, push(2));
    expect(versions(await a.local.read(SPACE))).toEqual([2]);
  });

  it('never updates a signed attempt in place', async () => {
    const { local, handle } = await open(newPath());
    await local.transact(SPACE, push(1));
    expect(() => {
      handle.db.exec('UPDATE sync_queue SET attempts = 9');
    }).toThrow('immutable');
  });

  it.each([
    ['a non-JSON redo history', "redone_at = 'x'"],
    ['a mistyped redo history', 'redone_at = \'["x"]\''],
  ])('reports %s as corrupt, not as absent', async (_, assignment) => {
    const { local, handle } = await open(newPath());
    await local.transact(SPACE, push(1));
    handle.db.exec(`DROP TRIGGER sync_queue_immutable; UPDATE sync_queue SET ${assignment}`);
    await expect(local.read(SPACE)).rejects.toThrow('corrupt');
  });

  it('refuses a bad space id and stops notifying after unsubscribe', async () => {
    const { local } = await open(newPath());
    await expect(local.read('x')).rejects.toThrow('invalid_space');
    await expect(local.transact('x', () => 1)).rejects.toThrow('invalid_space');
    const seen: number[] = [];
    const stop = local.subscribe((change) => seen.push(change.revision));
    await local.transact(SPACE, () => 1);
    await Promise.resolve();
    stop();
    await local.transact(SPACE, () => 1);
    await Promise.resolve();
    expect(seen).toEqual([1]);
  });
});

const shortSignature = () => ({
  ...queued(2),
  record: { ...record(2), signature: bytes(1, 3) },
});

const columns = (handle: ReturnType<typeof openNodeSqlite>) =>
  handle.db
    .prepare(
      "SELECT p.name FROM sqlite_schema s, pragma_table_info(s.name) p WHERE s.type = 'table'",
    )
    .all()
    .map((row) => String(row.name));

describe('at rest', () => {
  it('has no plaintext column and drops fields the schema does not know', async () => {
    const path = newPath();
    const { local, trust, handle } = await open(path);
    const extra = { inner: 'SENTINEL-inner', key: 'SENTINEL-key' };
    await local.transact(SPACE, (d) => {
      const leaky = { ...record(1), ...extra };
      d.winners.set(ID, { record: leaky, seq: 1, state: 'verified', dirty: true, ...times });
      d.evidence.push({ kind: 'record', record: leaky, seq: 1, receivedAt: 1, ...extra });
      d.deferred.push({ record: leaky, seq: 2, receivedAt: 1 });
      d.queue.push({ ...queued(1), record: leaky, ...extra });
    });
    await expect(trust.addEvidence({ ...record(1), ...extra })).rejects.toThrow('invalid');
    expect(readFileSync(path).includes('SENTINEL')).toBe(false);
    const banned =
      /^(amount|currency|occurred_at|category_id|type|note|merchant|balance|body|key)$/;
    expect(columns(handle).filter((name) => banned.test(name))).toEqual([]);
  });

  it('migrates once', async () => {
    const { handle } = await open(newPath());
    await migrateMirror(handle);
    expect(handle.db.prepare('SELECT version FROM mirror_schema').all()).toHaveLength(1);
  });
});

describe('SqliteTrustStore', () => {
  const user = { userId: 'u_abc', serverName: 'a.example' };

  it('wipeUser empties the mirror and queue too', async () => {
    const { local, trust } = await open(newPath());
    await local.transact(SPACE, push(1));
    await trust.wipeUser();
    expect(await local.read(SPACE)).toMatchObject({ revision: 0, queue: [] });
  });

  it('refuses invalid input without storing it', async () => {
    const { trust } = await open(newPath());
    const bad = { ...user, userId: 'bob', umkPub: bytes(1) };
    await expect(trust.pin('own', bad)).rejects.toThrow('invalid');
    await expect(trust.pinSpaceKind('x', 'chat')).rejects.toThrow('invalid');
    await expect(
      trust.pinServer({ serverName: 'A', serverKey: bytes(1), discovery: '' }),
    ).rejects.toThrow('invalid');
    expect(await trust.getPin('own', bad)).toBeUndefined();
    expect(await trust.spaceKind('x')).toBeUndefined();
  });

  it.each([
    [
      'a non-JSON cutoff list',
      "INSERT INTO trust_revocations VALUES ('u_abc', 'a.example', 'd', 'retired', 1, 'x', zeroblob(64))",
    ],
    [
      'a mistyped obligation',
      "INSERT INTO trust_obligations VALUES ('o', 'x', 't', 'a', NULL, NULL, NULL, 0, 0, NULL, 0, 0)",
    ],
  ])('throws on %s instead of skipping it', async (_, sql) => {
    const { trust, handle } = await open(newPath());
    handle.db.exec(sql);
    const read = Promise.all([trust.signed(), trust.obligations()]);
    await expect(read).rejects.toThrow('invalid');
  });
});
