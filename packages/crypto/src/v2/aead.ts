import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { randomBytes } from '@noble/hashes/utils.js';

export const KEY_LENGTH = 32;
export const NONCE_LENGTH = 24;
export const TAG_LENGTH = 16;

export class AeadError extends Error {
  override readonly name = 'AeadError';
}

function checkKey(key: Uint8Array): void {
  if (key.length !== KEY_LENGTH) throw new AeadError('key must be 32 bytes');
}

export function seal(
  key: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
): { nonce: Uint8Array; ciphertext: Uint8Array } {
  checkKey(key);
  const nonce = randomBytes(NONCE_LENGTH);
  return { nonce, ciphertext: xchacha20poly1305(key, nonce, aad).encrypt(plaintext) };
}

export function open(
  key: Uint8Array,
  nonce: Uint8Array,
  ciphertext: Uint8Array,
  aad: Uint8Array,
): Uint8Array {
  checkKey(key);
  if (nonce.length !== NONCE_LENGTH) throw new AeadError('nonce must be 24 bytes');
  if (ciphertext.length < TAG_LENGTH) throw new AeadError('ciphertext shorter than the tag');
  try {
    return xchacha20poly1305(key, nonce, aad).decrypt(ciphertext);
  } catch {
    throw new AeadError('decryption failed');
  }
}
