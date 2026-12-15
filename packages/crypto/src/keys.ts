import { x25519 } from '@noble/curves/ed25519.js';
import { gcm } from '@noble/ciphers/aes.js';
import { utf8ToBytes } from '@noble/ciphers/utils.js';
import { argon2idAsync } from '@noble/hashes/argon2.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { DecryptionFailedError } from './types.js';
import type { Bytes, DerivedKeys, SealedBlob, UserKeypair } from './types.js';

/**
 * `m=2MB, t=2` — see docs/crypto-spec.md for why this is lighter than the RFC 9106 recommendation:
 * the only Argon2id backend available here is pure-JS, and heavier params cost seconds per call.
 */
export const ARGON2ID_PARAMS = { memoryKiB: 2048, iterations: 2, parallelism: 1 } as const;
export const HKDF_INFO_AUTH = 'moneta:auth';
export const HKDF_INFO_ENC = 'moneta:enc';

const GCM_NONCE_LENGTH = 12;

/** 16 random bytes, generated once at registration, stored in plaintext on the server. */
export function generateSalt(): Bytes {
  return randomBytes(16);
}

/**
 * MK  = Argon2id(password, salt, ARGON2ID_PARAMS)
 * → authKey = HKDF(MK, HKDF_INFO_AUTH), kek = HKDF(MK, HKDF_INFO_ENC)
 * Async because Argon2id runs through native/WASM.
 */
export async function deriveKeys(password: string, salt: Bytes): Promise<DerivedKeys> {
  const mk = await argon2idAsync(utf8ToBytes(password), salt, {
    t: ARGON2ID_PARAMS.iterations,
    m: ARGON2ID_PARAMS.memoryKiB,
    p: ARGON2ID_PARAMS.parallelism,
    dkLen: 32,
  });
  const authKey = hkdf(sha256, mk, undefined, utf8ToBytes(HKDF_INFO_AUTH), 32);
  const kek = hkdf(sha256, mk, undefined, utf8ToBytes(HKDF_INFO_ENC), 32);
  return { authKey, kek };
}

export function generateUserKeypair(): UserKeypair {
  const sk = x25519.utils.randomSecretKey();
  const pk = x25519.getPublicKey(sk);
  return { sk, pk };
}

/** AES-256-GCM(kek, sk). This blob lives on the server so devices can sync. */
export function wrapPrivateKey(sk: Bytes, kek: Bytes): SealedBlob {
  const nonce = randomBytes(GCM_NONCE_LENGTH);
  const ciphertext = gcm(kek, nonce).encrypt(sk);
  return { nonce, ciphertext };
}

/** Throws DecryptionFailedError when the password is wrong. */
export function unwrapPrivateKey(blob: SealedBlob, kek: Bytes): Bytes {
  try {
    return gcm(kek, blob.nonce).decrypt(blob.ciphertext);
  } catch {
    throw new DecryptionFailedError();
  }
}
