import * as P from '../../src/sync/projection.js';
import { SqliteDerivedStore } from '../../src/sync/sqlite-views.js';
import * as C from '@moneta/crypto';
import { expect, it } from 'vitest';
import { openNodeSqlite } from '../support/node-sqlite.js';
import { applyEntries } from '../../src/sync/apply-records.js';
import { migrateMirror, SqliteLocalStore } from '../../src/sync/sqlite-mirror.js';
const id = (n: number) => `01890a5d-ac96-774b-bcce-b302499b000${String(n)}`;
async function person(name: string, n: number) {
  const user = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = C.generateUserKeys();
  const store = new C.MemoryKeyStore();
  const deviceId = id(n);
  const dskPub = C.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = C.signObject(C.uekBindingCodec, binding, umk.secretKey);
  const recipient = { ...binding, uekBindingSig, umkPub: umk.publicKey, trust: 'pinned' as const };
  const certSig = C.signObject(C.deviceCertCodec, cert, umk.secretKey);
  const revocation = { user, devices: new Map() };
  const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
  const ctx = { cert, certSig, revocation, author };
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}

const alice = await person('alice', 1);
const spaceId = id(0);
const recordId = id(5);
const counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
const g = await C.buildGenesis(alice.w, { spaceId, counters, seen: {} }, alice.recipient);
const parent = C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope);
const money = { amount: 5, currency: 'VND', occurredAt: 1 };
const payload = { kind: 'transaction', ...money, attachments: [] };
const inner = { payload, deleted: false, seen: {}, keyringHead: C.keyringHeadOf(parent) };
const fields = { spaceId, recordId, epoch: 0, schemaVersion: 1, version: 1 };
const device = { authorDeviceId: alice.w.deviceId, devSeq: g.counters.devSeq + 1 };
const header = { ...fields, ...device, prevHash: g.counters.prevHash };
const v1 = await C.encryptRecord(header, inner, g.ek, alice.w.store);
const link = C.chainLinkOf(v1);
const prevHash = C.recordHash(link, link.nonce, link.ciphertextHash);
const edit = { ...header, version: 2, devSeq: header.devSeq + 1, prevHash };
const v2 = await C.encryptRecord(edit, inner, g.ek, alice.w.store);
const row = (record: C.RecordEnvelope, seq: number) => ({
  kind: 'row' as const,
  record,
  hints: { seq, updatedAt: new Date(seq).toISOString(), deletedAt: null },
});
const lookup = {
  held: (device: string) => Promise.resolve(device === alice.w.deviceId ? alice.ctx : undefined),
  fetch: () => {
    throw new Error('offline');
  },
};
const session = { spaceId, spaceKind: 'ledger' as const, lookup, self: alice.user };
const ownDevices = new Set([alice.w.deviceId]);
const input = { ...session, ownDevices, uekSecret: alice.uek.secretKey, now: 1, fullResync: true };
const base = g.records.map((record, i) => row(record, i + 1));

it('projects identical SQLite views in either order and on offline replay', async () => {
  const bytes = C.recordSigningInput(2, C.recordAad(v2), v2.nonce, v2.ciphertext);
  const future = { ...v2, format: 2, signature: await alice.w.store.sign(bytes) };
  const first = row(v1, 20),
    second = row(future, 21);
  for (const [a, b] of [
    [first, second],
    [second, first],
  ] as const) {
    const db = openNodeSqlite(':memory:'),
      derived = openNodeSqlite(':memory:');
    try {
      await migrateMirror(db);
      const store = new SqliteLocalStore(db),
        views = await SqliteDerivedStore.open(derived);
      const publish = P.createProjector(store, views);
      const empty: P.SpaceView = {
        revision: 0,
        members: [],
        records: new Map(),
        newerFormat: new Set(),
        pendingGaps: new Set(),
      };
      await views.replaceSpace(spaceId, empty);
      await views.replaceSpace(id(9), empty);
      const apply = (entries: typeof base) => applyEntries({ ...input, store, entries });
      for (const page of [[...base, a], [b]]) {
        const { judged } = await apply(page);
        await publish(spaceId, {
          revision: (await store.read(spaceId)).revision,
          judged,
          changes: [],
        });
      }
      const live = await P.readCurrentView(spaceId, store, views);
      expect(live?.records.get(recordId)).toEqual({
        recordId,
        version: 1,
        authorDeviceId: alice.w.deviceId,
        author: alice.user,
        payload,
        seq: 20,
        serverTime: 20,
      });
      expect(live?.newerFormat).toEqual(new Set([recordId]));
      const { judged } = await apply([]);
      const held = await store.read(spaceId);
      const records = new Map(
        P.entriesOf(held, [], judged).map((entry) => [entry.recordId, entry]),
      );
      const rebuilt = { records, ...P.marksOf(held), members: [], revision: held.revision };
      expect(rebuilt).toEqual({ ...live, revision: held.revision });
      const high = views.replaceSpace(spaceId, rebuilt);
      const low = views.replaceSpace(spaceId, empty);
      await high;
      const stale = { name: 'ViewError', code: 'stale_revision' };
      await expect(low).rejects.toMatchObject(stale);
      expect(await views.read(spaceId)).toEqual(rebuilt);
      await expect(
        views.applyVerified(spaceId, { ...empty, put: [], remove: [recordId] }),
      ).rejects.toMatchObject(stale);
      expect(await views.read(spaceId)).toEqual(rebuilt);
      expect(await views.read(id(9))).toEqual(empty);
    } finally {
      db.close();
      derived.close();
    }
  }
});
