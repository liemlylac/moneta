import type { Bytes, DerivedKeys, SealedBlob, UserKeypair } from './types.js';

export const ARGON2ID_PARAMS = { memoryKiB: 65536, iterations: 3, parallelism: 1 } as const;
export const HKDF_INFO_AUTH = 'moneta:auth';
export const HKDF_INFO_ENC = 'moneta:enc';

/** 16 random bytes, generated once at registration, stored in plaintext on the server. */
export function generateSalt(): Bytes {
  throw new Error('not implemented');
}

/**
 * MK  = Argon2id(password, salt, ARGON2ID_PARAMS)
 * → authKey = HKDF(MK, HKDF_INFO_AUTH), kek = HKDF(MK, HKDF_INFO_ENC)
 * Async because Argon2id runs through native/WASM.
 */
export async function deriveKeys(password: string, salt: Bytes): Promise<DerivedKeys> {
  throw new Error('not implemented');
}

export function generateUserKeypair(): UserKeypair {
  throw new Error('not implemented');
}

/** AES-256-GCM(kek, sk). This blob lives on the server so devices can sync. */
export function wrapPrivateKey(sk: Bytes, kek: Bytes): SealedBlob {
  throw new Error('not implemented');
}

/** Throws DecryptionFailedError when the password is wrong. */
export function unwrapPrivateKey(blob: SealedBlob, kek: Bytes): Bytes {
  throw new Error('not implemented');
}
