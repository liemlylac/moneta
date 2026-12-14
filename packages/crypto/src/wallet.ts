import { x25519 } from '@noble/curves/ed25519.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { concatBytes, utf8ToBytes } from '@noble/ciphers/utils.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { decryptRecord, encryptRecord } from './records.js';
import { DecryptionFailedError } from './types.js';
import type { Bytes, EncryptedRecord, RotateResult } from './types.js';

const HKDF_INFO_WALLET_KEY_SEAL = 'moneta:wallet-key-seal';
const X25519_PK_LENGTH = 32;
/**
 * Safe to reuse a constant nonce: the symmetric key is HKDF-derived from a fresh ephemeral
 * ECDH on every call, so the (key, nonce) pair is never repeated.
 */
const ZERO_NONCE = new Uint8Array(24);

/** 32 random bytes. One key per wallet. */
export function generateWalletKey(): Bytes {
  return randomBytes(32);
}

/** HPKE / crypto_box_seal. The wallet owner wraps walletKey with the recipient's public key. */
export function sealWalletKey(walletKey: Bytes, recipientPk: Bytes): Bytes {
  const esk = x25519.utils.randomSecretKey();
  const epk = x25519.getPublicKey(esk);
  const shared = x25519.getSharedSecret(esk, recipientPk);
  const key = hkdf(
    sha256,
    shared,
    concatBytes(epk, recipientPk),
    utf8ToBytes(HKDF_INFO_WALLET_KEY_SEAL),
    32,
  );
  const ciphertext = xchacha20poly1305(key, ZERO_NONCE).encrypt(walletKey);
  return concatBytes(epk, ciphertext);
}

/** The recipient unwraps the wallet key with their own keypair. */
export function openWalletKey(wrapped: Bytes, sk: Bytes, pk: Bytes): Bytes {
  const epk = wrapped.subarray(0, X25519_PK_LENGTH);
  const ciphertext = wrapped.subarray(X25519_PK_LENGTH);
  const shared = x25519.getSharedSecret(sk, epk);
  const key = hkdf(
    sha256,
    shared,
    concatBytes(epk, pk),
    utf8ToBytes(HKDF_INFO_WALLET_KEY_SEAL),
    32,
  );
  try {
    return xchacha20poly1305(key, ZERO_NONCE).decrypt(ciphertext);
  } catch {
    throw new DecryptionFailedError();
  }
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
  const newWalletKey = generateWalletKey();
  const newKeyVersion = args.oldKeyVersion + 1;

  const reencrypted = args.records.map((record) => {
    const payload = decryptRecord({ walletKey: args.oldWalletKey, record });
    return encryptRecord({
      walletKey: newWalletKey,
      walletId: record.walletId,
      recordId: record.recordId,
      keyVersion: newKeyVersion,
      schemaVersion: record.schemaVersion,
      payload,
    });
  });

  const wrappedKeys: Record<string, Bytes> = {};
  for (const member of args.remainingMembers) {
    wrappedKeys[member.userId] = sealWalletKey(newWalletKey, member.pk);
  }

  return { newWalletKey, newKeyVersion, reencrypted, wrappedKeys };
}
