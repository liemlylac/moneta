import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { DecryptionFailedError } from './types.js';
import type { Bytes, EncryptedFile } from './types.js';

const GCM_NONCE_LENGTH = 12;
const XCHACHA_NONCE_LENGTH = 24;

/**
 * Attachments use their OWN fileKey, not the shared walletKey.
 * Why: images load lazily one at a time, and rotating walletKey then only needs
 * the fileKey re-wrapped instead of re-encrypting gigabytes.
 */
export function encryptFile(file: Bytes, walletKey: Bytes): EncryptedFile {
  const fileKey = randomBytes(32);
  const nonce = randomBytes(XCHACHA_NONCE_LENGTH);
  const ciphertext = xchacha20poly1305(fileKey, nonce).encrypt(file);

  const wrapNonce = randomBytes(GCM_NONCE_LENGTH);
  const wrappedFileKey = {
    nonce: wrapNonce,
    ciphertext: gcm(walletKey, wrapNonce).encrypt(fileKey),
  };

  return { wrappedFileKey, nonce, ciphertext };
}

export function decryptFile(enc: EncryptedFile, walletKey: Bytes): Bytes {
  let fileKey: Bytes;
  try {
    fileKey = gcm(walletKey, enc.wrappedFileKey.nonce).decrypt(enc.wrappedFileKey.ciphertext);
  } catch {
    throw new DecryptionFailedError();
  }
  try {
    return xchacha20poly1305(fileKey, enc.nonce).decrypt(enc.ciphertext);
  } catch {
    throw new DecryptionFailedError();
  }
}
