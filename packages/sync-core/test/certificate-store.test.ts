import { fixtureDevice } from './support/device-id.js';
import * as C from '@moneta/crypto';
import { expect, it } from 'vitest';
import { MemoryCertificateStore, readCertificates } from '../src/local/certificate-store.js';

const umk = C.generateUserKeys().umk;
const owner = { userId: 'u_alice', serverName: 'a.example' };
const devices = await Promise.all([1, 2, 3].map(() => fixtureDevice(owner)));
function signed(n: number, userId = 'u_alice', claim?: string) {
  const { dskPub } = devices[n - 1]!;
  const derived = C.deriveDeviceId({ ...owner, userId }, dskPub);
  const deviceId = claim ?? derived;
  const cert = {
    userId,
    serverName: 'a.example',
    deviceId,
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
const a = signed(1),
  b = signed(2),
  conflict = signed(1, 'u_bob', a.cert.deviceId);
const invalid = { code: 'invalid' };
// Same derived id, validly signed, different content.
const otherCert = { ...a.cert, createdAt: 2 };
const other = {
  ...a,
  cert: otherCert,
  certSig: C.signObject(C.deviceCertCodec, otherCert, umk.secretKey),
};

it('isolates snapshots and accepts exact retries across users', async () => {
  const store = new MemoryCertificateStore();
  const batch = structuredClone([a, b, signed(3, 'u_bob')]);
  const expected = structuredClone(batch);
  await store.save(batch);
  batch[0]!.cert.dskPub.fill(0);
  const read = await store.read();
  expect(read).toEqual(expected);
  read[0]!.umkPub.fill(0);
  read[1]!.certSig.fill(0);
  await store.save(expected);
  expect(await store.read()).toEqual(expected);
});

it('rejects conflicts within a batch and against a concurrent winner without partial writes', async () => {
  const store = new MemoryCertificateStore();
  await expect(store.save([a, conflict])).rejects.toMatchObject(invalid);
  expect(await store.read()).toEqual([]);
  const results = await Promise.allSettled([store.save([a]), store.save([b, conflict])]);
  expect(results).toMatchObject([{ status: 'fulfilled' }, { status: 'rejected', reason: invalid }]);
  expect(await store.read()).toEqual([a]);
});

it.each([
  conflict,
  { ...a, certSig: new Uint8Array(64) },
  { ...a, cert: { ...a.cert, createdAt: 2 } },
  { ...a, umkPub: new Uint8Array(32) },
  { ...a, cert: { ...a.cert, extra: true } },
])('refuses corrupt storage and rolls back a corrupt batch %#', async (bad) => {
  const store = new MemoryCertificateStore();
  await expect(store.save([b, bad])).rejects.toMatchObject(invalid);
  expect(await store.read()).toEqual([]);
  await expect(
    readCertificates({ read: async () => [b, bad], save: async () => {} }),
  ).rejects.toMatchObject(invalid);
});

it('rejects a second valid certificate for one id, in a batch and against a winner', async () => {
  const store = new MemoryCertificateStore();
  await expect(store.save([a, other])).rejects.toMatchObject(invalid);
  expect(await store.read()).toEqual([]);
  const results = await Promise.allSettled([store.save([a]), store.save([b, other])]);
  expect(results).toMatchObject([{ status: 'fulfilled' }, { status: 'rejected', reason: invalid }]);
  expect(await store.read()).toEqual([a]);
});
