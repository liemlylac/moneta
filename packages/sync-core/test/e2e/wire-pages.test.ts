import * as crypto from '@moneta/crypto';
import { ENDPOINTS, encodePushRecord, pushRequestFor } from '@moneta/protocol';
import { RecordInner, toBase64url } from '@moneta/schema';
import { expect, it, vi } from 'vitest';
import { decodePage, encodeBatch } from '../../src/sync/wire-pages.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302${n.toString().padStart(8, '0')}`;
const spaceId = id(1);
const timestamp = '2026-08-11T09:12:00.000Z';

it('pushes signed records through an injected peer and only verifies accepted pull entries', async () => {
  const key = crypto.generateSpaceKey();
  const { umk } = crypto.generateUserKeys();
  const store = new crypto.MemoryKeyStore();
  const cert: crypto.DeviceCert = {
    userId: 'u_alice',
    serverName: 'example.com',
    deviceId: id(2),
    createdAt: 1,
    dskPub: crypto.publicKeyFromJwk(await store.generateSigningKey()),
    securityLevel: store.securityLevel(),
  };
  const inner = { payload: 'test', deleted: false, seen: {}, keyringHead: null };
  const sign = (n: number, prevHash: Uint8Array, payload = inner.payload) =>
    crypto.encryptRecord(
      {
        spaceId,
        recordId: id(n),
        epoch: 0,
        schemaVersion: 1,
        authorDeviceId: cert.deviceId,
        version: 1,
        devSeq: n - 2,
        prevHash,
      },
      { ...inner, payload },
      key,
      store,
    );
  const predecessor = await sign(3, crypto.GENESIS_PREV_HASH);
  const stub = crypto.stubOf(predecessor);
  const prevHash = crypto.recordHash(stub, stub.nonce, stub.ciphertextHash);
  const winner = await sign(4, prevHash);
  const oversized = await sign(5, crypto.GENESIS_PREV_HASH, 'x'.repeat(65_350));
  expect(oversized.ciphertext.length).toBe(65_552);

  const peer = (body: string): string => {
    const pushed = JSON.parse(body) as unknown;
    ENDPOINTS.find(({ id }) => id === 'sync.push')!.body!.parse(pushed);
    const [first, second] = pushRequestFor(spaceId).parse(pushed).records;
    const { deleted: _firstDeleted, ciphertext: _ciphertext, ...signedStub } = first!;
    const { deleted: _secondDeleted, ...signedRow } = second!;
    const { deleted: _oversizedDeleted, ...bad } = encodePushRecord(oversized, false);
    const ciphertextHash = toBase64url(stub.ciphertextHash);
    const records = [
      { ...signedStub, seq: 1, supersededAt: timestamp, ciphertextHash },
      { ...bad, seq: 2, updatedAt: timestamp, deletedAt: null },
      { ...signedRow, seq: 3, updatedAt: timestamp, deletedAt: timestamp },
    ];
    return JSON.stringify({ records, nextSeq: 3, hasMore: false });
  };

  const copies = [predecessor, winner].map((record) => ({ record, deleted: false }));
  const wire = peer(JSON.stringify(encodeBatch(copies, spaceId)));
  const result = decodePage(JSON.parse(wire) as unknown, spaceId);
  expect(result).toMatchObject({
    nextSeq: 3,
    hasMore: false,
    entries: [
      { kind: 'stub', hints: { seq: 1, supersededAt: timestamp } },
      { kind: 'rejected', reason: 'malformed', hints: { seq: 2, recordId: oversized.recordId } },
      { kind: 'row', hints: { seq: 3, updatedAt: timestamp, deletedAt: timestamp } },
    ],
  });

  const { userId, serverName } = cert;
  const author = { userId, serverName, umkPub: umk.publicKey, trust: 'pinned' as const };
  const certSig = crypto.signObject(crypto.deviceCertCodec, cert, umk.secretKey);
  const context = { cert, certSig, author, keys: [key], canWrite: () => true };
  const verifyRow = vi.fn(crypto.verifyRecord);
  const verifyStub = vi.fn(crypto.verifyStub);
  for (const entry of result.entries) {
    if (entry.kind === 'stub') verifyStub(entry.stub, context);
    if (entry.kind !== 'row') continue;
    const reading = verifyRow(entry.record, context);
    expect(reading.status === 'verified' && RecordInner.parse(reading.inner)).toEqual(inner);
  }
  expect(verifyRow.mock.calls).toEqual([[winner, context]]);
  expect(verifyStub.mock.calls).toEqual([[stub, context]]);
});
