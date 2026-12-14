import { generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { gcm } from '@noble/ciphers/aes.js';
import { utf8ToBytes } from '@noble/ciphers/utils.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { DecryptionFailedError } from './types.js';
import type { Bytes, SealedBlob } from './types.js';

export const HKDF_INFO_RECOVERY = 'moneta:recovery';

const GCM_NONCE_LENGTH = 12;
/** 128 bits of entropy → 12 words per BIP39. */
const RECOVERY_CODE_STRENGTH_BITS = 128;

/** BIP39, 12 words, 128 bits of entropy. Display is MANDATORY at registration. */
export function generateRecoveryCode(): string {
  return generateMnemonic(wordlist, RECOVERY_CODE_STRENGTH_BITS);
}

/** Whitespace/case differences must not change the derived key. */
function normalizeRecoveryCode(recoveryCode: string): string {
  return recoveryCode.trim().toLowerCase().replace(/\s+/g, ' ');
}

function deriveRecoveryKey(recoveryCode: string): Bytes {
  return hkdf(
    sha256,
    utf8ToBytes(normalizeRecoveryCode(recoveryCode)),
    undefined,
    utf8ToBytes(HKDF_INFO_RECOVERY),
    32,
  );
}

/** Wrap sk a second time, with a key derived from the recovery code. */
export function wrapPrivateKeyWithRecovery(sk: Bytes, recoveryCode: string): SealedBlob {
  const key = deriveRecoveryKey(recoveryCode);
  const nonce = randomBytes(GCM_NONCE_LENGTH);
  const ciphertext = gcm(key, nonce).encrypt(sk);
  return { nonce, ciphertext };
}

export function unwrapPrivateKeyWithRecovery(blob: SealedBlob, recoveryCode: string): Bytes {
  const key = deriveRecoveryKey(recoveryCode);
  try {
    return gcm(key, blob.nonce).decrypt(blob.ciphertext);
  } catch {
    throw new DecryptionFailedError();
  }
}
