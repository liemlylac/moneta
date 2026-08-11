import type { Bytes, SealedBlob } from './types.js';

export const HKDF_INFO_RECOVERY = 'moneta:recovery';

/** BIP39, 12 words, 128 bits of entropy. Display is MANDATORY at registration. */
export function generateRecoveryCode(): string {
  throw new Error('not implemented');
}

/** Wrap sk a second time, with a key derived from the recovery code. */
export function wrapPrivateKeyWithRecovery(sk: Bytes, recoveryCode: string): SealedBlob {
  throw new Error('not implemented');
}

export function unwrapPrivateKeyWithRecovery(blob: SealedBlob, recoveryCode: string): Bytes {
  throw new Error('not implemented');
}
