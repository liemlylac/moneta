import { describe, expect, it } from 'vitest';
import { p256 } from '@noble/curves/nist.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { AeadError } from '../../src/v2/aead.js';
import {
  jwkFromPublicKey,
  KeyStoreError,
  publicKeyFromJwk,
  verifyEs256,
} from '../../src/v2/device-keystore.js';
import { MemoryKeyStore } from '../../src/v2/testing/memory-keystore.js';

describe('MemoryKeyStore', () => {
  it('signs raw 64-byte ES256 that verifies with the exported public key', async () => {
    const store = new MemoryKeyStore();
    const jwk = await store.generateSigningKey();
    expect(await store.publicKey()).toEqual(jwk);
    const data = randomBytes(100);
    const signature = await store.sign(data);
    expect(signature.length).toBe(64);
    const publicKey = publicKeyFromJwk(jwk);
    expect(verifyEs256(publicKey, data, signature)).toBe(true);
    expect(verifyEs256(publicKey, randomBytes(100), signature)).toBe(false);
  });

  it('accepts a high-s signature, as hardware may produce', async () => {
    const store = new MemoryKeyStore();
    const publicKey = publicKeyFromJwk(await store.generateSigningKey());
    const data = randomBytes(32);
    const low = p256.Signature.fromBytes(await store.sign(data));
    const high = new p256.Signature(low.r, p256.Point.CURVE().n - low.s).toBytes();
    expect(verifyEs256(publicKey, data, high)).toBe(true);
  });

  it('throws before a signing key exists', async () => {
    const store = new MemoryKeyStore();
    await expect(store.sign(randomBytes(8))).rejects.toThrow(KeyStoreError);
    await expect(store.publicKey()).rejects.toThrow(KeyStoreError);
  });

  it('unwrap(wrap(x)) returns x and a tampered blob throws', async () => {
    const store = new MemoryKeyStore();
    const plain = randomBytes(32);
    const wrapped = await store.wrap(plain);
    expect(await store.unwrap(wrapped)).toEqual(plain);
    const tampered = wrapped.slice();
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
    await expect(store.unwrap(tampered)).rejects.toThrow(AeadError);
    await expect(new MemoryKeyStore().unwrap(wrapped)).rejects.toThrow(AeadError);
  });

  it('reports software and exposes no key material through its properties', async () => {
    const store = new MemoryKeyStore();
    await store.generateSigningKey();
    expect(store.securityLevel()).toBe('software');
    expect(Object.keys(store)).toEqual([]);
    expect(Object.getOwnPropertyNames(store)).toEqual([]);
    expect(JSON.stringify(store)).toBe('{}');
  });
});

describe('JWK conversion', () => {
  it('round-trips an uncompressed P-256 key and rejects bad input', () => {
    const publicKey = p256.getPublicKey(p256.utils.randomSecretKey(), false);
    expect(publicKeyFromJwk(jwkFromPublicKey(publicKey))).toEqual(publicKey);
    expect(() => jwkFromPublicKey(publicKey.subarray(1))).toThrow(KeyStoreError);
    expect(() => publicKeyFromJwk({ kty: 'EC', crv: 'P-256', x: 'AA', y: 'AA' })).toThrow(
      KeyStoreError,
    );
  });
});
