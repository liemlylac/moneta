import { expect, it } from 'vitest';
import type { z } from 'zod';
import {
  crossSignCodec,
  deviceCertCodec,
  generateUserKeys,
  handleClaimCodec,
  MemoryKeyStore,
  publicKeyFromJwk,
  signObject,
  verifyObject,
} from '@moneta/crypto';
import {
  SignedDeviceCert,
  SignedCrossSign,
  SignedHandleClaim,
  fromBase64url,
  toBase64url,
  uuidv7,
} from '../../src/index.js';

function decode(text: string) {
  const bytes = fromBase64url(text);
  if (!bytes) throw new Error('invalid base64url');
  return bytes;
}

function roundTrip<T, J>(
  codec: Parameters<typeof signObject<T>>[0],
  schema: z.ZodType<{ object: J; signature: string }>,
  value: T,
  object: J,
  restore: (json: J) => T,
) {
  const { umk } = generateUserKeys();
  const signature = toBase64url(signObject(codec, value, umk.secretKey));
  const wire = { object, signature };
  expect(schema.safeParse({ ...wire, signature: signature.slice(2) }).success).toBe(false);
  function verify(input: unknown) {
    const parsed = schema.parse(JSON.parse(JSON.stringify(input)));
    return verifyObject(codec, restore(parsed.object), decode(parsed.signature), umk.publicKey);
  }
  expect(verify(wire)).toEqual({ ok: true });
  const flipped = (signature.startsWith('A') ? 'B' : 'A') + signature.slice(1);
  expect(verify({ object, signature: flipped })).toEqual({ ok: false, reason: 'bad_signature' });
}

const user = { userId: 'u_abc', serverName: 'home.example' };

it('round trips a signed device cert', async () => {
  const store = new MemoryKeyStore();
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = {
    ...user,
    deviceId: uuidv7(),
    dskPub,
    securityLevel: store.securityLevel(),
    createdAt: 123,
  };
  roundTrip(
    deviceCertCodec,
    SignedDeviceCert,
    cert,
    { ...cert, dskPub: toBase64url(dskPub) },
    (json) => ({ ...json, dskPub: decode(json.dskPub) }),
  );
});

it('round trips a signed contact key', () => {
  const umkPub = generateUserKeys().umk.publicKey;
  roundTrip(
    crossSignCodec,
    SignedCrossSign,
    { ...user, umkPub },
    { ...user, umkPub: toBase64url(umkPub) },
    (json) => ({ ...json, umkPub: decode(json.umkPub) }),
  );
});

it('round trips a signed handle claim', () => {
  const claim = { ...user, username: 'alice', issuedAt: 123 };
  roundTrip(handleClaimCodec, SignedHandleClaim, claim, claim, (json) => json);
});
