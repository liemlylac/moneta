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

  it('keeps the place of a changed map entry', async () => {
    const { local } = await open(newPath());
    const none = { seq: null, recordId: null, authorDeviceId: null };
    const reject = (reason: string) => ({ ...none, reason, receivedAt: 1 });
    await local.transact(SPACE, (d) => {
      d.rejected.set('a', reject('malformed'));
      d.rejected.set('b', reject('malformed'));
    });
    await local.transact(SPACE, (d) => d.rejected.set('a', reject('bad_signature')));
    expect([...(await local.read(SPACE)).rejected.keys()]).toEqual(['a', 'b']);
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

  const server = { serverName: 'a.example', serverKey: bytes(1), discovery: '{}' };
  const pin = { ...user, umkPub: bytes(1) };
  const revocation = {
    revocation: {
      ...user,
      ...{ deviceId: ID, reason: 'retired' as const, revokedAt: 1, cutoffs: [] },
    },
    signature: bytes(4, 64),
  };
  const rotation = {
    rotation: { ...user, oldUmkPub: bytes(1), newUmkPub: bytes(2), newUekPub: bytes(3) },
    ...{ oldSig: bytes(4, 64), newSig: bytes(5, 64) },
  };
  const obligation = (id: string) => ({
    ...{ id, spaceId: SPACE, trigger: 'leave', action: 'remove', observedEpoch: 1 },
    ...{ attempts: 0, batchId: null, done: false, dismissed: false },
  });
  async function filled(trust: SqliteTrustStore) {
    await trust.pin('contact', pin);
    await trust.addEvidence(record(1));
    await trust.addRevocation(revocation, bytes(1));
    await trust.addRotation(rotation);
    await trust.pinSpaceKind(SPACE, 'ledger');
    await trust.pinServer(server);
    await trust.addObligation(obligation('one'));
  }
  const dump = (handle: ReturnType<typeof openNodeSqlite>) =>
    handle.db
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
      .all()
      .map((t) => handle.db.prepare(`SELECT * FROM ${String(t['name'])}`).all());

  const reads: [string, (t: SqliteTrustStore) => Promise<unknown>][] = [
    ['trust_pins', (t) => t.getPin('contact', user)],
    ['trust_pins', (t) => t.pin('contact', pin)],
    ['trust_pins', (t) => t.repin('contact', bytes(1), pin)],
    ['trust_evidence', (t) => t.signed()],
    ['trust_revocations', (t) => t.signed()],
    ['trust_rotations', (t) => t.signed()],
    ['trust_space_kinds', (t) => t.spaceKind(SPACE)],
    ['trust_space_kinds', (t) => t.pinSpaceKind(SPACE, 'ledger')],
    ['trust_server_pins', (t) => t.serverPin('a.example')],
    ['trust_server_pins', (t) => t.pinServer(server)],
    ['trust_obligations', (t) => t.obligations()],
    ['trust_obligations', (t) => t.addObligation(obligation('one'))],
    ['trust_obligations', (t) => t.updateObligation('one', () => ({}))],
  ];
  it.each(reads)('throws on a %s row of another version', async (table, read) => {
    const { trust, handle } = await open(newPath());
    await filled(trust);
    await read(trust);
    handle.db.exec(`UPDATE ${table} SET row_version = 2`);
    const before = dump(handle);
    await expect(read(trust)).rejects.toThrow('invalid');
    expect(dump(handle)).toEqual(before);
  });

  it.each<[string, string, (t: SqliteTrustStore) => Promise<unknown>]>([
    ['cutoff list', "trust_revocations SET cutoffs = 'x'", (t) => t.signed()],
    ['admitting key', "trust_revocations SET umk_pub = x'00'", (t) => t.signed()],
    ['evidence nonce', "trust_evidence SET nonce = x'00'", (t) => t.signed()],
    ['rotation key', "trust_rotations SET new_umk_pub = x'00'", (t) => t.signed()],
    ['pinned key', "trust_pins SET umk_pub = x'00'", (t) => t.pin('contact', pin)],
    ['space kind', "trust_space_kinds SET kind = 'x'", (t) => t.pinSpaceKind(SPACE, 'chat')],
    ['server key', "trust_server_pins SET server_key = x'00'", (t) => t.pinServer(server)],
    ['obligation', "trust_obligations SET space_id = 'x'", (t) => t.obligations()],
  ])('throws on a corrupt %s instead of skipping it', async (_, assignment, read) => {
    const { trust, handle } = await open(newPath());
    await filled(trust);
    handle.db.exec(`PRAGMA ignore_check_constraints = 1; UPDATE ${assignment}`);
    await expect(read(trust)).rejects.toThrow('invalid');
  });

  it('a confirmed server replacement also replaces a row of another version', async () => {
    const { trust, handle } = await open(newPath());
    await trust.pinServer(server);
    handle.db.exec('UPDATE trust_server_pins SET row_version = 2');
    await trust.replaceServerPin(server);
    expect(await trust.serverPin('a.example')).toEqual(server);
  });

  it('never replaces a held copy, rotation or revocation', async () => {
    const { trust, handle } = await open(newPath());
    await filled(trust);
    const held = await trust.signed();
    const rows = dump(handle);
    await trust.addEvidence({ ...record(1), ciphertext: bytes(9, 272) });
    const { revocation: body, signature } = revocation;
    await trust.addRevocation({ revocation: { ...body, revokedAt: 2 }, signature }, bytes(1));
    await trust.addRotation({
      ...rotation,
      rotation: { ...rotation.rotation, newUekPub: bytes(9) },
    });
    expect(await trust.signed()).toEqual(held);
    expect(dump(handle)).toEqual(rows);
  });

  it('refuses a revocation without a 32-byte admitting key', async () => {
    const { trust } = await open(newPath());
    await expect(trust.addRevocation(revocation, bytes(1, 31))).rejects.toThrow('invalid');
    expect((await trust.signed()).revocations).toEqual([]);
  });

  it('reports a row the table refuses instead of dropping it silently', async () => {
    const { trust } = await open(newPath());
    // Passes the port's schema, breaks a CHECK of the DDL.
    await expect(trust.addEvidence({ ...record(1), format: 0 })).rejects.toThrow('constraint');
    expect((await trust.signed()).evidence).toEqual([]);
  });

  it('keeps obligation order through updates from two handles', async () => {
    const path = newPath();
    const [a, b] = [await open(path), await open(path)];
    for (const id of ['one', 'two', 'three']) await a.trust.addObligation(obligation(id));
    const bump = (t: SqliteTrustStore) =>
      t.updateObligation('one', (o) => ({ attempts: o.attempts + 1 }));
    await Promise.all([bump(a.trust), bump(b.trust), bump(a.trust), bump(b.trust)]);
    const held = await b.trust.obligations();
    expect(held.map((o) => [o.id, o.attempts])).toEqual([
      ['one', 4],
      ['two', 0],
      ['three', 0],
    ]);
  });

  it.each([
    ['wipeUser', (t: SqliteTrustStore) => t.wipeUser()],
    ['wipe', (t: SqliteTrustStore) => t.wipe()],
  ])('%s that fails partway removes nothing', async (_, wipe) => {
    const { local, trust, handle } = await open(newPath());
    await local.transact(SPACE, push(1));
    await filled(trust);
    handle.db.exec(
      "CREATE TRIGGER stop BEFORE DELETE ON trust_obligations BEGIN SELECT raise(ABORT, 'stop'); END",
    );
    const before = dump(handle);
    await expect(wipe(trust)).rejects.toThrow('stop');
    expect(dump(handle)).toEqual(before);
  });
});
