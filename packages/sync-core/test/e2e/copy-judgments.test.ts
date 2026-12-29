import * as C from '@moneta/crypto';
import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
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

it('reopens sorted copies and migrates old evidence without inventing a timestamp', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'copy-judgments-'));
  const open = () => openNodeSqlite(join(dir, 'mirror.db'));
  let handle = open();
  try {
    await migrateMirror(handle);
    const store = new SqliteLocalStore(handle);
    await applyEntries({ ...input, store, entries: [...base, row(v1, 20)] });
    await applyEntries({ ...input, store, entries: [row(v2, 21)] });
    for (const hint of [20, null]) {
      if (hint === null)
        handle.db.exec(
          'ALTER TABLE signed_evidence DROP COLUMN updated_at; ALTER TABLE records_deferred DROP COLUMN updated_at; UPDATE mirror_schema SET version=1',
        );
      handle.close();
      handle = open();
      await migrateMirror(handle);
      const reopened = new SqliteLocalStore(handle);
      const result = await applyEntries({ ...input, store: reopened, entries: [] });
      expect(result.changes).toEqual([]);
      expect(result.judged.get(recordId)).toEqual([
        { record: v2, author: alice.user, inner, seq: 21, updatedAt: 21 },
        { record: v1, author: alice.user, inner, seq: 20, updatedAt: hint },
      ]);
    }
  } finally {
    handle.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
