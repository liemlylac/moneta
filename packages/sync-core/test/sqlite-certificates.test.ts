import { fixtureDevice } from './support/device-id.js';
import * as C from '@moneta/crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryCertificateStore } from '../src/local/certificate-store.js';
import { SqliteCertificateStore } from '../src/sync/sqlite-certificates.js';
import { migrateMirror, SqliteTrustStore } from '../src/sync/sqlite-mirror.js';
import { openNodeSqlite } from './support/node-sqlite.js';

const umk = C.generateUserKeys().umk;
const owner = { userId: 'u_alice', serverName: 'a.example' };
const devices = await Promise.all([1, 2, 3].map(() => fixtureDevice(owner)));
function signed(n: number, userId = 'u_alice', claim?: string) {
  const { dskPub } = devices[n - 1]!;
  const derived = C.deriveDeviceId({ ...owner, userId }, dskPub);
  const cert = {
    userId,
    serverName: 'a.example',
    deviceId: claim ?? derived,
    dskPub,
    securityLevel: 'software' as const,
    createdAt: 1,
  };
  return {
    cert,
    certSig: C.signObject(C.deviceCertCodec, cert, umk.secretKey),
    umkPub: umk.publicKey,
  };
}
const a = signed(3),
  b = signed(2),
  c = signed(1, 'u_bob'),
  conflict = signed(3, 'u_bob', a.cert.deviceId);
const invalid = { code: 'invalid' };
// Same derived id, validly signed, different content.
const otherCert = { ...a.cert, createdAt: 2 };
const other = {
  ...a,
  cert: otherCert,
  certSig: C.signObject(C.deviceCertCodec, otherCert, umk.secretKey),
};
const handles: ReturnType<typeof openNodeSqlite>[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
});
async function open() {
  const handle = openNodeSqlite(':memory:');
  handles.push(handle);
  await migrateMirror(handle);
  return { handle, db: handle.db, store: new SqliteCertificateStore(handle) };
}

describe.each(['memory', 'sqlite'])('%s certificates', (kind) => {
  const create = async () =>
    kind === 'memory' ? new MemoryCertificateStore() : (await open()).store;
  it('isolates inputs and outputs, preserving order across duplicates and retries', async () => {
    const store = await create();
    const batch = structuredClone([a, b, a, c]);
    await store.save(batch);
    batch[0]!.cert.dskPub.fill(0);
    const rows = await store.read();
    expect(rows).toEqual([a, b, c]);
    rows[1]!.certSig.fill(0);
    await store.save([c, b]);
    expect(await store.read()).toEqual([a, b, c]);
  });
  it('rejects conflicting owners in one batch and across competing saves', async () => {
    const store = await create();
    await expect(store.save([a, conflict])).rejects.toMatchObject(invalid);
    expect(await store.read()).toEqual([]);
    expect(await Promise.allSettled([store.save([a]), store.save([b, conflict])])).toMatchObject([
      { status: 'fulfilled' },
      { status: 'rejected', reason: invalid },
    ]);
    expect(await store.read()).toEqual([a]);
  });
  it('rejects a second valid certificate for one id, in a batch and across saves', async () => {
    const store = await create();
    await expect(store.save([a, other])).rejects.toMatchObject(invalid);
    expect(await store.read()).toEqual([]);
    expect(await Promise.allSettled([store.save([a]), store.save([b, other])])).toMatchObject([
      { status: 'fulfilled' },
      { status: 'rejected', reason: invalid },
    ]);
    expect(await store.read()).toEqual([a]);
  });
  it('rejects the whole batch for an invalid signature', async () => {
    const store = await create();
    await store.save([a]);
    await expect(store.save([b, { ...c, certSig: a.certSig }])).rejects.toMatchObject(invalid);
    expect(await store.read()).toEqual([a]);
  });
});

it('skips held rows and rolls back earlier inserts on a late failure', async () => {
  const { db, store } = await open();
  await store.save([a]);
  db.exec(`CREATE TRIGGER stop BEFORE INSERT ON trust_certificates WHEN NEW.device_id != '${b.cert.deviceId}'
    BEGIN SELECT raise(ABORT,'stop'); END`);
  await store.save([a]);
  await expect(store.save([b, c])).rejects.toThrow('stop');
  expect(await store.read()).toEqual([a]);
  db.exec('DROP TRIGGER stop');
  await store.save([b, c]);
  expect(await store.read()).toEqual([a, b, c]);
});

it.each(['created_at = 2', 'row_version = 2', 'umk_pub = zeroblob(32)'])(
  'refuses changed storage on read and save for %s',
  async (assignment) => {
    const { db, store } = await open();
    await store.save([a, b]);
    db.exec(`UPDATE trust_certificates SET ${assignment} WHERE rowid = 2`);
    await expect(store.read()).rejects.toMatchObject(invalid);
    await expect(store.save([c])).rejects.toMatchObject(invalid);
    expect(db.prepare('SELECT device_id FROM trust_certificates ORDER BY rowid').all()).toEqual(
      [a, b].map((x) => ({ device_id: x.cert.deviceId })),
    );
  },
);

it.each(['wipeUser', 'wipe'] as const)('clears certificates with %s', async (method) => {
  const { handle, store } = await open();
  await store.save([a]);
  await new SqliteTrustStore(handle)[method]();
  expect(await store.read()).toEqual([]);
});

it('upgrades v2 once, preserving mirror and trust rows', async () => {
  const { handle, db, store } = await open();
  db.exec(`DROP TABLE trust_certificates;
    UPDATE mirror_schema SET version=2;
    INSERT INTO sync_cursor VALUES ('x',1,2,NULL),('y',3,4,5);
    INSERT INTO trust_space_kinds (space_id,kind) VALUES ('x','chat'),('y','ledger')`);
  const snapshot = () =>
    ['sync_cursor', 'trust_space_kinds'].map((table) =>
      db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
    );
  const before = snapshot();
  await migrateMirror(handle);
  await store.save([a]);
  await migrateMirror(handle);
  expect(db.prepare('SELECT version FROM mirror_schema').all()).toEqual([{ version: 3 }]);
  expect(
    db.prepare("SELECT strict FROM pragma_table_list WHERE name='trust_certificates'").get(),
  ).toEqual({ strict: 1 });
  expect(snapshot()).toEqual(before);
  expect(await store.read()).toEqual([a]);
});
