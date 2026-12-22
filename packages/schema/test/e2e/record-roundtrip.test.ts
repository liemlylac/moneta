import { expect, it } from 'vitest';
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
  type RecordInner as CryptoInner,
} from '@moneta/crypto';
import { z } from 'zod';
import { CheckpointPayload, KeyringPayload, RecordInner, toBase64url } from '../../src/index.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000000';
const id = (n: number) => `01890a5d-ac96-774b-bcce-b302${n.toString().padStart(8, '0')}`;
const store = new MemoryKeyStore();
const keys = generateUserKeys();
const ek = generateSpaceKey();
const cert: DeviceCert = {
  userId: 'u_alice',
  serverName: 'example.com',
  deviceId: id(1),
  dskPub: publicKeyFromJwk(await store.generateSigningKey()),
  securityLevel: store.securityLevel(),
  createdAt: 1_765_800_000_000,
};
const certSig = signObject(deviceCertCodec, cert, keys.umk.secretKey);
const author = { userId: cert.userId, serverName: cert.serverName, trust: 'pinned' as const };

// Writes through packages/crypto and returns what a reader gets after verification.
let devSeq = 0;
async function write(inner: Partial<CryptoInner> & { payload: unknown }, version = 1) {
  devSeq += 1;
  const header = {
    spaceId: SPACE,
    epoch: 0,
    schemaVersion: 1,
    authorDeviceId: cert.deviceId,
    recordId: id(100 + devSeq),
    version,
    devSeq,
    prevHash: new Uint8Array(32).fill(devSeq === 1 ? 0 : devSeq),
  };
  const full = { deleted: false, seen: {}, keyringHead: null, ...inner };
  const record = await encryptRecord(header, full, ek, store);
  const ctx = { cert, certSig, author: { ...author, umkPub: keys.umk.publicKey }, keys: [ek] };
  const reading = verifyRecord(record, { ...ctx, canWrite: () => true });
  if (reading.status !== 'verified') throw new Error(`not opened: ${reading.status}`);
  return reading.inner;
}

const admin = { userId: cert.userId, serverName: cert.serverName, role: 'admin' };
const devices = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [id(200 + i), i + 1]));

it('reads membership, member_list (with a keyringHead) and checkpoint records', async () => {
  const membership = { kind: 'membership', action: 'add', ...admin };
  const inner = RecordInner.parse(await write({ payload: membership }));
  expect(KeyringPayload.parse(inner.payload)).toEqual(membership);

  const keyringHead = { recordId: id(101), version: 1, hash: toBase64url(new Uint8Array(32)) };
  const memberList = { kind: 'member_list', members: [admin] };
  const listed = RecordInner.parse(await write({ payload: memberList, keyringHead }));
  expect(listed.keyringHead).toEqual(keyringHead);
  expect(KeyringPayload.parse(listed.payload)).toEqual(memberList);

  const checkpoint = { kind: 'checkpoint', floors: devices };
  const read = RecordInner.parse(await write({ payload: checkpoint, seen: devices }));
  expect(Object.keys(read.seen)).toHaveLength(31);
  expect(CheckpointPayload.parse(read.payload)).toEqual(checkpoint);
});

it('rejects an inner that crypto accepts (a deletion with a payload); z.unknown() would not', async () => {
  const deletion = await write({ payload: null, deleted: true }, 2);
  expect(RecordInner.parse(deletion)).toMatchObject({ payload: null, deleted: true });
  const accepted = await write({ payload: { kind: 'membership' }, deleted: true });
  expect(RecordInner.safeParse(accepted).success).toBe(false);
  expect(z.unknown().safeParse(accepted).success).toBe(true);
});
