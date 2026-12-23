import {
  assessSpace,
  deviceCertCodec,
  encryptRecord,
  generateSpaceKey,
  generateUserKeys,
  MemoryKeyStore,
  publicKeyFromJwk,
  recordHash,
  signObject,
  stubOf,
  verifyRecord,
  verifyStub,
  type DeviceCert,
} from '@moneta/crypto';
import { ENDPOINTS, encodePushRecord } from '@moneta/protocol';
import { expect, it } from 'vitest';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { isPushPending, reconcilePush } from '../../src/sync/push-result.js';

it('stops retrying a signed refused stub while accounting still requires the served copy', async () => {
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
  expect(verifyRecord(record, { ...ctx, canWrite: () => true, keys: [key] }).status).toBe(
    'verified',
  );

  const store = new MemoryLocalStore();
  await store.transact(spaceId, (draft) => {
    draft.queue.push({
      ...{ record, deleted: true, batchId: null, queuedAt: 1 },
      ...{ attempts: 0, notBefore: 0, redoneAt: [], receipt: null },
    });
  });

  const bodySchema = ENDPOINTS.find(({ id }) => id === 'sync.push')?.body;
  if (!bodySchema) throw new Error('sync.push missing');
  const post = async (body: unknown) => {
    expect(bodySchema.parse(body)).toEqual({ records: [encodePushRecord(record, true)] });
    return { results: [{ recordId, outcome: 'refused_stub', seq: 400, reason: 'future_reason' }] };
  };
  const request = {
    records: (await store.read(spaceId)).queue
      .filter(isPushPending)
      .map((copy) => encodePushRecord(copy.record, copy.deleted)),
  };
  expect(await reconcilePush(store, { spaceId, request }, await post(request))).toEqual({
    status: 'applied',
    warnings: [{ code: 'W12', spaceId, recordId }],
  });
  const held = await store.read(spaceId);
  expect(held.queue.filter(isPushPending)).toEqual([]);
  expect(held.queue[0]).toMatchObject({ record, receipt: { seq: 400, reason: 'refused' } });

  const link = verifyStub(stubOf(record), ctx);
  const prevHash = recordHash(link, link.nonce, link.ciphertextHash);
  const successor = await encryptRecord(
    { ...record, version: 2, devSeq: 2, prevHash },
    { payload: null, deleted: true, seen: { [deviceId]: 1 }, keyringHead: null },
    key,
    keys,
  );
  const laterSeen = [{ link: verifyStub(stubOf(successor), ctx), stub: true }];
  expect(held.evidence).toEqual([]);
  expect(assessSpace(laterSeen).missing).toEqual([{ deviceId, from: 1, to: 1 }]);
  expect(assessSpace([...laterSeen, { link, stub: true }]).missing).toEqual([]);
});
