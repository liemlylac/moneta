import * as crypto from '@moneta/crypto';
import { encodePushRecord } from '@moneta/protocol';
import { afterEach, expect, it } from 'vitest';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { applyEntries } from '../../src/sync/apply-records.js';
import { createProjector } from '../../src/sync/projection.js';
import { SqliteDerivedStore } from '../../src/sync/sqlite-views.js';
import { decodePage } from '../../src/sync/wire-pages.js';
import { openNodeSqlite } from '../support/node-sqlite.js';

const db = openNodeSqlite(':memory:');
afterEach(db.close);

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a000${String(n)}`;

it('projects signed peer rows through the mirror', async () => {
  const [spaceId, deviceId, recordId, hiddenId] = [id(0), id(9), id(2), id(3)];
  const user = { userId: 'u_abc', serverName: 'example.com' };
  const self = { userId: 'u_reader', serverName: 'example.com' };
  const { uek, umk } = crypto.generateUserKeys();
  const reader = crypto.generateUserKeys();
  const recipient = (who: typeof user, keys: typeof reader) => {
    const binding = { ...who, uekPub: keys.uek.publicKey };
    return {
      ...binding,
      umkPub: keys.umk.publicKey,
      trust: 'pinned' as const,
      uekBindingSig: crypto.signObject(crypto.uekBindingCodec, binding, keys.umk.secretKey),
    };
  };
  const store = new crypto.MemoryKeyStore();
  const dskPub = crypto.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const ctx = {
    cert,
    certSig: crypto.signObject(crypto.deviceCertCodec, cert, umk.secretKey),
    author: { ...user, umkPub: umk.publicKey, trust: 'pinned' as const },
    revocation: crypto.buildRevocationIndex(user, [umk.publicKey], []).index,
  };
  const writer = { user, deviceId, store };
  const genesis = await crypto.buildGenesis(
    writer,
    {
      spaceId,
      seen: {},
      counters: { devSeq: 0, prevHash: crypto.GENESIS_PREV_HASH },
    },
    recipient(user, { uek, umk }),
  );
  let counters = genesis.counters;
  let epoch = genesis;
  const head = () => crypto.chainLinkOf(epoch.records.at(-1) as crypto.RecordEnvelope);
  async function write(
    recordId: string,
    version: number,
    note: string | null,
    key = epoch.ek,
    tamper = false,
  ) {
    const fields = { kind: 'transaction', amount: 7, currency: 'USD', occurredAt: 1, note };
    const sealed = await crypto.encryptRecord(
      {
        spaceId,
        recordId,
        version,
        authorDeviceId: deviceId,
        epoch: epoch.epoch,
        schemaVersion: 1,
        devSeq: counters.devSeq + 1,
        prevHash: counters.prevHash,
      },
      {
        deleted: note === null,
        seen: {},
        keyringHead: crypto.keyringHeadOf(head()),
        payload: note === null ? null : fields,
      },
      key,
      store,
    );
    if (tamper) return { ...sealed, signature: new Uint8Array(64) };
    const link = crypto.chainLinkOf(sealed);
    counters = {
      devSeq: link.devSeq,
      prevHash: crypto.recordHash(link, link.nonce, link.ciphertextHash),
    };
    return sealed;
  }
  const past = await write(hiddenId, 1, 'before join');
  epoch = await crypto.buildTransition(
    writer,
    {
      spaceId,
      seen: {},
      counters,
      state: genesis.state,
      ek: genesis.ek,
      parent: head(),
      recipients: [recipient(user, { uek, umk }), recipient(self, reader)],
    },
    { adds: [{ ...self, role: 'member', history: 'from-join' }] },
  );
  counters = epoch.counters;
  const mirror = new MemoryLocalStore();
  const views = await SqliteDerivedStore.open(db);
  const publish = createProjector(mirror, views);
  await views.replaceSpace(spaceId, {
    revision: 0,
    records: new Map(),
    members: [],
    newerFormat: new Set(),
    pendingGaps: new Set(),
  });

  let seq = 0;
  async function sync(...rows: crypto.RecordEnvelope[]) {
    const records = rows.map((row) => {
      const { deleted: _deleted, ...sent } = encodePushRecord(row, false);
      return { ...sent, seq: ++seq, updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null };
    });
    const page = decodePage({ records, nextSeq: seq, hasMore: false }, spaceId);
    const result = await applyEntries({
      store: mirror,
      lookup: { held: async () => undefined, fetch: async () => ctx },
      spaceId,
      spaceKind: 'ledger',
      self,
      now: 1,
      ownDevices: new Set(),
      uekSecret: reader.uek.secretKey,
      entries: page.entries,
      cursor: page.nextSeq,
      fullResync: true,
    });
    const held = await mirror.read(spaceId);
    await publish(spaceId, {
      revision: held.revision,
      changes: result.changes.filter((c) => c.type === 'verified'),
    });
    return held;
  }
  const first = await write(recordId, 1, 'pho');
  await sync(...genesis.records, past, ...epoch.records, first);
  expect(await views.search(spaceId, 'pho')).toEqual([recordId]);
  const rejected = await sync(await write(recordId, 2, 'forged', epoch.ek, true));
  expect([...rejected.rejected.values()]).toContainEqual(expect.objectContaining({ recordId }));
  expect(await views.search(spaceId, 'forged')).toEqual([]);
  expect(await views.search(spaceId, 'pho')).toEqual([recordId]);
  await sync(await write(recordId, 2, 'com tam'));
  expect(await views.search(spaceId, 'pho')).toEqual([]);
  expect(await views.search(spaceId, 'com tam')).toEqual([recordId]);
  const hidden = await sync(await write(hiddenId, 2, 'secret', epoch.hk));
  expect(hidden.winners.get(hiddenId)?.state).toBe('hidden');
  expect(await views.search(spaceId, 'secret')).toEqual([]);
  expect(await views.search(spaceId, 'before join')).toEqual([]);
  await sync(await write(recordId, 3, null));
  expect(await views.search(spaceId, 'com tam')).toEqual([]);
});
