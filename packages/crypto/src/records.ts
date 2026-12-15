import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { bytesToUtf8, concatBytes, utf8ToBytes } from '@noble/ciphers/utils.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { AadMismatchError } from './types.js';
import type { Bytes, DecryptRecordInput, EncryptRecordInput, EncryptedRecord } from './types.js';

export const PAD_BLOCK_SIZE = 256;

const XCHACHA_NONCE_LENGTH = 24;

function u16be(n: number): Bytes {
  return new Uint8Array([(n >> 8) & 0xff, n & 0xff]);
}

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
  return concatBytes(
    utf8ToBytes(args.walletId),
    utf8ToBytes(args.recordId),
    u16be(args.keyVersion),
    u16be(args.schemaVersion),
  );
}

/** Pad to a multiple of PAD_BLOCK_SIZE to hide note length. Uses ISO/IEC 7816-4. */
export function pad(data: Bytes, blockSize: number = PAD_BLOCK_SIZE): Bytes {
  const total = Math.ceil((data.length + 1) / blockSize) * blockSize;
  const out = new Uint8Array(total);
  out.set(data);
  out[data.length] = 0x80;
  return out;
}

export function unpad(data: Bytes): Bytes {
  for (let i = data.length - 1; i >= 0; i--) {
    const byte = data[i];
    if (byte === 0x80) {
      return data.subarray(0, i);
    }
    if (byte !== 0) {
      break;
    }
  }
  throw new Error('invalid padding');
}

/** XChaCha20-Poly1305, fresh random 24-byte nonce on every write. */
export function encryptRecord(input: EncryptRecordInput): EncryptedRecord {
  const nonce = input.nonce ?? randomBytes(XCHACHA_NONCE_LENGTH);
  const aad = buildAad(input);
  const plaintext = pad(utf8ToBytes(JSON.stringify(input.payload)));
  const ciphertext = xchacha20poly1305(input.walletKey, nonce, aad).encrypt(plaintext);
  return {
    recordId: input.recordId,
    walletId: input.walletId,
    keyVersion: input.keyVersion,
    schemaVersion: input.schemaVersion,
    nonce,
    ciphertext,
  };
}

/** Verify the AAD first. On mismatch throw AadMismatchError — do NOT return null. */
export function decryptRecord(input: DecryptRecordInput): unknown {
  const aad = buildAad(input.record);
  try {
    const padded = xchacha20poly1305(input.walletKey, input.record.nonce, aad).decrypt(
      input.record.ciphertext,
    );
    const raw = unpad(padded);
    return JSON.parse(bytesToUtf8(raw)) as unknown;
  } catch {
    // AEAD authenticates key + nonce + AAD + ciphertext together, so a wrong key, a swapped
    // ciphertext (mismatched AAD), and corrupt padding are indistinguishable after the fact.
    throw new AadMismatchError();
  }
}
