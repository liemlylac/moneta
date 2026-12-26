import * as crypto from '@moneta/crypto';
import { decodeRecord, encodePushRecord } from '@moneta/protocol';
import { afterEach, expect, it } from 'vitest';
import { authenticateEntry } from '../../src/local/authorship.js';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { readPayload } from '../../src/sync/payload.js';
import * as P from '../../src/sync/projection.js';
import { SqliteDerivedStore } from '../../src/sync/sqlite-views.js';
import { openNodeSqlite } from '../support/node-sqlite.js';

const db = openNodeSqlite(':memory:');
afterEach(db.close);

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a000${String(n)}`;

it('projects signed peer rows through the mirror', async () => {
  const [spaceId, deviceId, recordId] = [id(0), id(9), id(2)];
  const user = { userId: 'u_abc', serverName: 'example.com' };
  const { umk } = crypto.generateUserKeys();
  const store = new crypto.MemoryKeyStore();
  const dskPub = crypto.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const ctx = {
    cert,
    certSig: crypto.signObject(crypto.deviceCertCodec, cert, umk.secretKey),
    author: { ...user, umkPub: umk.publicKey, trust: 'pinned' as const },
    revocation: crypto.buildRevocationIndex(user, [umk.publicKey], []).index,
  };
  const ek = crypto.generateSpaceKey();
  const mirror = new MemoryLocalStore();
  const views = await SqliteDerivedStore.open(db);
  const publish = P.createProjector(mirror, views);
  await views.replaceSpace(spaceId, {
    ...{ revision: 0, records: new Map(), members: [] },
    ...{ newerFormat: new Set(), pendingGaps: new Set() },
  });

  let devSeq = 0;
  async function sync(version: number, note: string | null, { key = ek, tamper = false } = {}) {
    const fields = { kind: 'transaction', amount: 7, currency: 'USD', occurredAt: 1, note };
    const inner = { deleted: note === null, seen: {}, keyringHead: null };
    const sealed = await crypto.encryptRecord(
      {
        ...{ spaceId, recordId, version, authorDeviceId: deviceId, epoch: 1, schemaVersion: 1 },
        ...{ devSeq: ++devSeq, prevHash: new Uint8Array(32) },
      },
      { ...inner, payload: note === null ? null : fields },
      key,
      store,
    );
    const row = tamper ? { ...sealed, signature: new Uint8Array(64) } : sealed;
    const served = decodeRecord(encodePushRecord(row, inner.deleted));
    if (!served.ok) throw new Error(served.reason);
    const lookup = { held: async () => ctx, fetch: async () => undefined };
    const auth = await authenticateEntry(served.record, lookup);
    if (auth.status !== 'authenticated') return auth.status;
    const reading = readPayload(auth, {
      ...{ spaceKind: 'ledger', keys: { ek }, canWrite: () => true },
      ...{ verdict: undefined, trustedUmks: [umk.publicKey] },
    });
    const revision = await mirror.transact(spaceId, (draft) => {
      const at = { seq: devSeq, updatedAt: 1, deletedAt: null, receivedAt: 1, dirty: false };
      if (reading.status === 'verified' || reading.status === 'hidden')
        draft.winners.set(recordId, { record: row, state: reading.status, ...at });
      return draft.revision + 1;
    });
    const changes =
      reading.status === 'verified' ? [{ record: row, author: user, inner: reading.inner }] : [];
    await publish(spaceId, { revision, changes });
    return reading.status;
  }
  await sync(1, 'pho');
  expect(await sync(2, 'forged', { tamper: true })).toBe('rejected');
  expect(await views.search(spaceId, 'forged')).toEqual([]);
  await sync(2, 'com tam');
  expect(await views.search(spaceId, 'pho')).toEqual([]);
  expect(await views.search(spaceId, 'com tam')).toEqual([id(2)]);
  expect(await sync(3, 'secret', { key: crypto.generateSpaceKey() })).toBe('hidden');
  expect(await views.search(spaceId, 'secret')).toEqual([]);
  expect(await views.search(spaceId, 'com tam')).toEqual([]);
  await sync(4, 'new');
  expect(await sync(5, null)).toBe('verified');
  expect(await views.search(spaceId, 'new')).toEqual([]);
});
