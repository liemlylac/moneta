import type { Bytes, EncryptedRecord, RotateResult } from './types.js';

/** 32 random bytes. One key per wallet. */
export function generateWalletKey(): Bytes {
  throw new Error('not implemented');
}

/** HPKE / crypto_box_seal. The wallet owner wraps walletKey with the recipient's public key. */
export function sealWalletKey(walletKey: Bytes, recipientPk: Bytes): Bytes {
  throw new Error('not implemented');
}

/** The recipient unwraps the wallet key with their own keypair. */
export function openWalletKey(wrapped: Bytes, sk: Bytes, pk: Bytes): Bytes {
  throw new Error('not implemented');
}

/**
 * Revoke access: generate a new walletKey, re-encrypt EVERY record in the wallet,
 * and wrap the new key for the remaining members.
 * The result must be written by the server in a SINGLE transaction.
 *
 * Product note: this does not claw back data the removed member already downloaded.
 */
export function rotateWalletKey(args: {
  oldWalletKey: Bytes;
  oldKeyVersion: number;
  walletId: string;
  records: EncryptedRecord[];
  remainingMembers: Array<{ userId: string; pk: Bytes }>;
}): RotateResult {
  throw new Error('not implemented');
}
