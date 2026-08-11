import type { Bytes, EncryptedFile } from './types.js';

/**
 * Attachments use their OWN fileKey, not the shared walletKey.
 * Why: images load lazily one at a time, and rotating walletKey then only needs
 * the fileKey re-wrapped instead of re-encrypting gigabytes.
 */
export function encryptFile(file: Bytes, walletKey: Bytes): EncryptedFile {
  throw new Error('not implemented');
}

export function decryptFile(enc: EncryptedFile, walletKey: Bytes): Bytes {
  throw new Error('not implemented');
}
