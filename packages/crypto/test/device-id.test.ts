import { readFileSync } from 'node:fs';
import { hexToBytes } from '@noble/hashes/utils.js';
import { expect, it } from 'vitest';
import {
  deriveDeviceId,
  deviceIdMatches,
  IdentityError,
  type DeviceCert,
  generateUserKeys,
  MemoryKeyStore,
  publicKeyFromJwk,
  sealInboxMessage,
  signObject,
  deviceCertCodec,
  uekBindingCodec,
} from '../src/index.js';

const vectors = JSON.parse(
  readFileSync(new URL('./device-id-vectors.json', import.meta.url), 'utf8'),
) as (Pick<DeviceCert, 'serverName' | 'userId' | 'deviceId'> & { dskPub: string })[];
const first = vectors[0]!;
const cert: DeviceCert = {
  ...first,
  dskPub: hexToBytes(first.dskPub),
  createdAt: 0,
  securityLevel: 'software',
};

it.each(vectors)('matches the independent answer for $serverName', (vector) => {
  const value = { ...cert, ...vector, dskPub: hexToBytes(vector.dskPub) };
  expect(deriveDeviceId(value, value.dskPub)).toBe(value.deviceId);
  expect(deviceIdMatches(value)).toBe(true);
});

it('binds each field and sets version and variant', () => {
  const store = new MemoryKeyStore();
  return store.generateSigningKey().then((jwk) => {
    for (const change of [
      { serverName: 'b' },
      { userId: 'u_b' },
      { dskPub: publicKeyFromJwk(jwk) },
    ]) {
      const changed = { ...cert, ...change };
      const id = deriveDeviceId(changed, changed.dskPub);
      expect(id).toMatch(/-8...-[89ab]/);
      expect(id).not.toBe(cert.deviceId);
      expect(deviceIdMatches(changed)).toBe(false);
    }
  });
});

it('rejects malformed fields before deriving', () => {
  for (const change of [
    ...[
      '',
      'A',
      'bücher.example',
      'a..b',
      '-a',
      'a:443',
      'a:01',
      'a:65536',
      'a:1:2',
      'a'.repeat(64),
      vectors[2]!.serverName.replace('bbb', 'bbbb'),
    ].map((serverName) => ({ serverName })),
    { userId: 'u_' },
    { userId: 'u_8' },
    { dskPub: cert.dskPub.slice(0, 64) },
    { dskPub: new Uint8Array(65) },
    { dskPub: Uint8Array.of(4, ...new Uint8Array(64)) },
  ]) {
    const bad = { ...cert, ...change };
    expect(() => deriveDeviceId(bad, bad.dskPub)).toThrow(IdentityError);
    expect(deviceIdMatches(bad)).toBe(false);
  }
  expect(deviceIdMatches({ ...cert, createdAt: -1 })).toBe(false);
});

it('allows v8 inbox devices while keeping transaction ids v7', async () => {
  const store = new MemoryKeyStore();
  const { umk, uek } = generateUserKeys();
  const sender = { ...cert, dskPub: publicKeyFromJwk(await store.generateSigningKey()) };
  const author = {
    cert: sender,
    certSig: signObject(deviceCertCodec, sender, umk.secretKey),
    author: { ...sender, umkPub: umk.publicKey, trust: 'pinned' as const },
  };
  const binding = { ...cert, uekPub: uek.publicKey };
  const keys = {
    ...cert,
    binding,
    bindingSig: signObject(uekBindingCodec, binding, umk.secretKey),
    umkPub: umk.publicKey,
    trust: 'verified' as const,
  };
  const seal = (transactionId: string) =>
    sealInboxMessage(
      { transactionId, type: 'sas', step: 'commitment', body: new Uint8Array(32) },
      author,
      cert,
      keys,
      store,
    );
  await expect(seal('01890a5d-ac96-774b-bcce-b302099a8057')).resolves.toBeInstanceOf(Uint8Array);
  await expect(seal(cert.deviceId)).rejects.toMatchObject({ code: 'malformed' });
});
