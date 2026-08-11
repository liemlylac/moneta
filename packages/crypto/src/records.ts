import type { Bytes, DecryptRecordInput, EncryptRecordInput, EncryptedRecord } from './types.js';

export const PAD_BLOCK_SIZE = 256;

/**
 * AAD = wallet_id || record_id || key_version || schema_version
 * Without the AAD, a malicious server could swap ciphertexts between records.
 */
export function buildAad(args: {
  walletId: string;
  recordId: string;
  keyVersion: number;
  schemaVersion: number;
}): Bytes {
  throw new Error('not implemented');
}

/** Pad to a multiple of PAD_BLOCK_SIZE to hide note length. Uses ISO/IEC 7816-4. */
export function pad(data: Bytes, blockSize?: number): Bytes {
  throw new Error('not implemented');
}

export function unpad(data: Bytes): Bytes {
  throw new Error('not implemented');
}

/** XChaCha20-Poly1305, fresh random 24-byte nonce on every write. */
export function encryptRecord(input: EncryptRecordInput): EncryptedRecord {
  throw new Error('not implemented');
}

/** Verify the AAD first. On mismatch throw AadMismatchError — do NOT return null. */
export function decryptRecord(input: DecryptRecordInput): unknown {
  throw new Error('not implemented');
}
