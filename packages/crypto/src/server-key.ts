import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { abytes, bytesToHex, isBytes } from '@noble/hashes/utils.js';
import { base64url, fromBase64url } from './dpop.js';
import { EncodingError } from './encoding.js';
import type { KeyPair } from './identity.js';

const PREFIX = 'ed25519:';

export function generateServerKey(): KeyPair {
  return ed25519.keygen();
}

export function serverKeyFromSeed(seed: Uint8Array): KeyPair {
  abytes(seed, 32, 'seed');
  return ed25519.keygen(new Uint8Array(seed));
}

export function encodeServerKey(publicKey: Uint8Array): string {
  abytes(publicKey, 32, 'publicKey');
  return PREFIX + base64url(publicKey);
}

export function decodeServerKey(text: string): Uint8Array {
  if (typeof text !== 'string' || text.length !== PREFIX.length + 43 || !text.startsWith(PREFIX)) {
    throw new EncodingError('invalid server key');
  }
  const publicKey = fromBase64url(text.slice(PREFIX.length));
  if (!publicKey || encodeServerKey(publicKey) !== text) {
    throw new EncodingError('invalid server key');
  }
  return publicKey;
}

export function serverKeyId(publicKey: Uint8Array): string {
  abytes(publicKey, 32, 'publicKey');
  return bytesToHex(sha256(publicKey).subarray(0, 8));
}

export function signWithServerKey(secretKey: Uint8Array, message: Uint8Array): Uint8Array {
  return ed25519.sign(message, secretKey);
}

export function verifyServerSignature(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (!isBytes(publicKey) || publicKey.length !== 32 || !isBytes(message)) return false;
  if (!isBytes(signature) || signature.length !== 64) return false;
  return ed25519.verify(signature, message, publicKey, { zip215: false });
}
