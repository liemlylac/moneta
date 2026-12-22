import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { generateMnemonic, mnemonicToEntropy } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { AeadError, NONCE_LENGTH, open, seal } from './aead.js';
import { EncodingError, lp, text } from './encoding.js';
import type { UserKeys, UserRef } from './identity.js';
import { hkdf, label } from './kdf.js';

export const BACKUP_BLOB_VERSION = 0x02;
const ENTROPY_LENGTH = 16;
const SECRET_LENGTH = 32;

export class RecoveryError extends Error {
  override readonly name = 'RecoveryError';
}

export function decodeFields(bytes: Uint8Array, count: number): Uint8Array[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fields: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 4 > bytes.length) throw new EncodingError('truncated fields');
    const length = view.getUint32(offset, false);
    offset += 4;
    if (offset + length > bytes.length) throw new EncodingError('truncated fields');
    fields.push(bytes.slice(offset, offset + length));
    offset += length;
  }
  if (offset !== bytes.length) throw new EncodingError('trailing bytes');
  return fields;
}

export function encodeUserSecrets({ umk, uek }: UserKeys): Uint8Array {
  if (umk.secretKey.length !== SECRET_LENGTH || uek.secretKey.length !== SECRET_LENGTH)
    throw new EncodingError('bad user keys');
  return lp(umk.secretKey, uek.secretKey);
}

export function decodeUserSecrets(bytes: Uint8Array): UserKeys {
  const [umkSecret, uekSecret] = decodeFields(bytes, 2);
  if (umkSecret?.length !== SECRET_LENGTH || uekSecret?.length !== SECRET_LENGTH)
    throw new EncodingError('bad user keys');
  return {
    umk: { secretKey: umkSecret, publicKey: ed25519.getPublicKey(umkSecret) },
    uek: { secretKey: uekSecret, publicKey: x25519.getPublicKey(uekSecret) },
  };
}

export function generateRecoveryKey(): string {
  return generateMnemonic(wordlist, ENTROPY_LENGTH * 8);
}

export function recoveryEntropy(words: string): Uint8Array {
  let entropy: Uint8Array;
  try {
    entropy = mnemonicToEntropy(words.trim().toLowerCase().split(/\s+/).join(' '), wordlist);
  } catch {
    throw new RecoveryError('not a valid recovery key');
  }
  if (entropy.length !== ENTROPY_LENGTH) throw new RecoveryError('recovery key must be 12 words');
  return entropy;
}

export function deriveBackupKey(entropy: Uint8Array): Uint8Array {
  if (entropy.length !== ENTROPY_LENGTH) throw new RecoveryError('entropy must be 16 bytes');
  return hkdf(entropy, 'moneta:backup:v2');
}

function backupAad({ userId, serverName }: UserRef): Uint8Array {
  return lp(label('moneta:backup-blob:v2'), text(userId), text(serverName));
}

export function sealBackup(backupKey: Uint8Array, keys: UserKeys, owner: UserRef): Uint8Array {
  const { nonce, ciphertext } = seal(backupKey, encodeUserSecrets(keys), backupAad(owner));
  return concatBytes(Uint8Array.of(BACKUP_BLOB_VERSION), nonce, ciphertext);
}

export function openBackup(backupKey: Uint8Array, blob: Uint8Array, owner: UserRef): UserKeys {
  if (blob[0] !== BACKUP_BLOB_VERSION) throw new RecoveryError('unknown backup blob version');
  let plain: Uint8Array;
  try {
    plain = open(
      backupKey,
      blob.subarray(1, 1 + NONCE_LENGTH),
      blob.subarray(1 + NONCE_LENGTH),
      backupAad(owner),
    );
  } catch (error) {
    if (error instanceof AeadError)
      throw new RecoveryError('backup does not open with this recovery key');
    throw error;
  }
  return decodeUserSecrets(plain);
}
