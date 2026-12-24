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
} from '@moneta/crypto';
import { RecordInner, RecordPayload, SCHEMA_VERSION, toBase64url } from '../../src/index.js';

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

const who = { userId: cert.userId, serverName: cert.serverName, trust: 'pinned' as const };
let devSeq = 0;
async function roundTrip(payload: unknown) {
  devSeq += 1;
  const header = {
    spaceId: id(0),
    epoch: 0,
    schemaVersion: SCHEMA_VERSION,
    authorDeviceId: cert.deviceId,
    recordId: id(100 + devSeq),
    version: 1,
    devSeq,
    prevHash: new Uint8Array(32).fill(devSeq === 1 ? 0 : devSeq),
  };
  const inner = { payload, deleted: false, seen: {}, keyringHead: null };
  const record = await encryptRecord(header, inner, ek, store);
  const ctx = { cert, certSig, author: { ...who, umkPub: keys.umk.publicKey }, keys: [ek] };
  const reading = verifyRecord(record, { ...ctx, canWrite: () => true });
  if (reading.status !== 'verified') throw new Error(`not opened: ${reading.status}`);
  return RecordPayload.parse(RecordInner.parse(reading.inner).payload);
}

it('keeps the written integers through encrypt, verify and parse', async () => {
  const amount = Number.MAX_SAFE_INTEGER;
  const at = 1_765_800_000_123;
  const transaction = { kind: 'transaction', amount, currency: 'VND', occurredAt: at };
  expect(await roundTrip(transaction)).toEqual({ ...transaction, attachments: [] });

  // The shape packages/crypto history.ts writes.
  const b64 = (n: number) => toBase64url(new Uint8Array(n));
  const member = { userId: cert.userId, serverName: cert.serverName };
  const snapshot = {
    kind: 'opening_snapshot',
    ...member,
    historyFrom: 1,
    admissionHash: b64(32),
    balanceSealVersion: 2,
    sealedBalances: [{ ...member, enc: b64(32), ct: b64(272) }],
    config: { categories: [], budgets: [] },
    configStale: false,
    cut: { [cert.deviceId]: 1 },
    coveredIds: [],
    coveredIdsComplete: true,
  };
  expect(await roundTrip(snapshot)).toEqual(snapshot);
});
