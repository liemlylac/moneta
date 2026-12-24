import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  deviceCertCodec,
  encryptRecord,
  generateSpaceKey,
  generateUserKeys,
  MemoryKeyStore,
  publicKeyFromJwk,
  signObject,
  verifyRecord,
  type DeviceCert,
} from '@moneta/crypto';
import { ENDPOINTS, encodePushRecord } from '@moneta/protocol';
import { expect, it } from 'vitest';
import { migrateMirror, SqliteLocalStore } from '../../src/sync/sqlite-mirror.js';
import { isPushPending, reconcilePush } from '../../src/sync/push-result.js';
import { openNodeSqlite } from '../support/node-sqlite.js';

it('keeps a signed offline write across restarts until the server answers', async () => {
  const spaceId = '01938c2a-0000-7000-8000-000000000001';
  const recordId = '01938c2a-0000-7000-8000-000000000002';
  const deviceId = '01938c2a-0000-7000-8000-000000000003';
  const user = { userId: 'u_abc234', serverName: 'example.com' };
  const { umk } = generateUserKeys();
  const keys = new MemoryKeyStore();
  const key = generateSpaceKey();
  const dskPub = publicKeyFromJwk(await keys.generateSigningKey());
  const cert: DeviceCert = { ...user, deviceId, dskPub, securityLevel: 'software', createdAt: 1 };
  const ctx = {
    cert,
    certSig: signObject(deviceCertCodec, cert, umk.secretKey),
    author: { ...user, umkPub: umk.publicKey, trust: 'pinned' as const },
  };
  const record = await encryptRecord(
    {
      ...{ spaceId, recordId, authorDeviceId: deviceId, epoch: 0, schemaVersion: 1 },
      ...{ devSeq: 1, version: 1, prevHash: new Uint8Array(32) },
    },
    { payload: null, deleted: true, seen: {}, keyringHead: null },
    key,
    keys,
  );

  const dir = mkdtempSync(join(tmpdir(), 'moneta-mirror-e2e-'));
  const path = join(dir, 'mirror.db');
  const restart = async () => {
    const handle = openNodeSqlite(path);
    await migrateMirror(handle);
    return { handle, store: new SqliteLocalStore(handle) };
  };
  try {
    const offline = await restart();
    await offline.store.transact(spaceId, (draft) => {
      draft.winners.set(recordId, {
        ...{ record, seq: null, state: 'verified', dirty: true },
        ...{ updatedAt: null, deletedAt: null, receivedAt: 1 },
      });
      draft.counters.set(deviceId, { devSeq: 1, prevHash: new Uint8Array(32) });
      draft.queue.push({
        ...{ record, deleted: true, batchId: null, queuedAt: 1 },
        ...{ attempts: 0, notBefore: 0, redoneAt: [], receipt: null },
      });
    });
    offline.handle.close();

    const online = await restart();
    const request = {
      records: (await online.store.read(spaceId)).queue
        .filter(isPushPending)
        .map((copy) => encodePushRecord(copy.record, copy.deleted)),
    };
    const bodySchema = ENDPOINTS.find(({ id }) => id === 'sync.push')?.body;
    if (!bodySchema) throw new Error('sync.push missing');
    // The injected peer: a server that accepts the body and answers with a seq.
    expect(bodySchema.parse(request)).toEqual({ records: [encodePushRecord(record, true)] });
    const reply = { results: [{ recordId, outcome: 'row', seq: 7 }] };
    expect(await reconcilePush(online.store, { spaceId, request }, reply)).toEqual({
      status: 'applied',
      warnings: [],
    });
    online.handle.close();

    const after = await restart();
    const held = await after.store.read(spaceId);
    after.handle.close();
    expect(held.queue.filter(isPushPending)).toEqual([]);
    expect(held.queue[0]?.receipt).toEqual({ outcome: 'row', seq: 7, reason: null });
    expect(held.winners.get(recordId)?.dirty).toBe(false);
    const stored = held.winners.get(recordId)?.record;
    if (!stored) throw new Error('record lost');
    expect(verifyRecord(stored, { ...ctx, canWrite: () => true, keys: [key] }).status).toBe(
      'verified',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
