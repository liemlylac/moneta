import { hexToBytes } from '@noble/hashes/utils.js';
import { describe, expect, it, vi } from 'vitest';
import {
  decodeServerKey,
  encodeServerKey,
  generateServerKey,
  serverKeyFromSeed,
  serverKeyId,
  signWithServerKey,
  verifyServerSignature,
} from '../src/index.js';

// RFC 8032 §7.1, test 1 (empty message).
const seed = hexToBytes('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60');
const publicKey = hexToBytes('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
const signature = hexToBytes(
  'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155' +
    '5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
);
const empty = new Uint8Array();
const encoded = 'ed25519:11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo';
const id = '21fe31dfa154a261';

describe('server signing keys', () => {
  it('generates fresh 32-byte seeds and their matching public keys', () => {
    const first = generateServerKey();
    const second = generateServerKey();
    expect(first.secretKey).toHaveLength(32);
    expect(first.publicKey).toHaveLength(32);
    expect(first.publicKey).not.toEqual(second.publicKey);
    expect(serverKeyFromSeed(first.secretKey)).toEqual(first);
  });

  it('propagates CSPRNG failure', () => {
    const failure = new Error('randomness unavailable');
    const random = vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(() => {
      throw failure;
    });
    try {
      expect(generateServerKey).toThrow(failure);
    } finally {
      random.mockRestore();
    }
  });

  it('derives the RFC public key and its lowercase SHA-256 prefix', () => {
    const input = seed.slice();
    const pair = serverKeyFromSeed(input);
    input.fill(0);
    expect(pair).toEqual({ secretKey: seed, publicKey });
    expect(serverKeyId(pair.publicKey)).toBe(id);
    expect(serverKeyId(generateServerKey().publicKey)).toMatch(/^[0-9a-f]{16}$/);
  });

  it.each([0, 31, 33, 64])('rejects a %i-byte key', (size) => {
    const bad = new Uint8Array(size);
    expect(() => serverKeyFromSeed(bad)).toThrow();
    expect(() => signWithServerKey(bad, empty)).toThrow();
    expect(() => encodeServerKey(bad)).toThrow();
    expect(() => serverKeyId(bad)).toThrow();
    expect(verifyServerSignature(bad, empty, signature)).toBe(false);
  });

  it('round-trips canonical unpadded base64url', () => {
    expect(encodeServerKey(publicKey)).toBe(encoded);
    expect(decodeServerKey(encoded)).toEqual(publicKey);
    const bytes = new Uint8Array(32).fill(0xfb);
    expect(encodeServerKey(bytes)).toMatch(/^ed25519:-_/);
    expect(decodeServerKey(encodeServerKey(bytes))).toEqual(bytes);
  });

  it.each([
    encoded.replace('ed25519', 'ED25519'),
    encoded.slice(0, -1),
    encoded + 'A',
    encoded + '=',
    encoded.replace('_', '='),
    encoded.replace('_', '+'),
    encoded.replace('_', '/'),
    encoded.replace('_', ' '),
    encoded.slice(0, -1) + 'p', // Nonzero unused bits decode to the same bytes.
    encoded.replace('ed25519:', `ed25519:${id.toUpperCase()}:`),
  ])('rejects malformed discovery text (case %#)', (text) => {
    expect(() => decodeServerKey(text)).toThrow();
  });

  it('signs and verifies the RFC message byte for byte', () => {
    expect(signWithServerKey(seed, empty)).toEqual(signature);
    expect(verifyServerSignature(publicKey, empty, signature)).toBe(true);
  });

  it('rejects a one-bit change to the message or signature and a different key', () => {
    const message = Uint8Array.of(0x70);
    const signed = signWithServerKey(seed, message);
    expect(verifyServerSignature(publicKey, message, signed)).toBe(true);
    expect(verifyServerSignature(publicKey, Uint8Array.of(0x71), signed)).toBe(false);
    expect(verifyServerSignature(generateServerKey().publicKey, message, signed)).toBe(false);
    signed[0] = signed[0]! ^ 1;
    expect(verifyServerSignature(publicKey, message, signed)).toBe(false);
  });

  it('returns false for malformed signatures and invalid public keys', () => {
    for (const size of [0, 63, 64, 65]) {
      expect(verifyServerSignature(publicKey, empty, new Uint8Array(size).fill(0xff))).toBe(false);
    }
    expect(verifyServerSignature(new Uint8Array(32).fill(0xff), empty, signature)).toBe(false);
    expect(verifyServerSignature(new Uint8Array(32), empty, new Uint8Array(64))).toBe(false);
  });
});
