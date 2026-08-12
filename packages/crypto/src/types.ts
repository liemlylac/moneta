/** Every key and blob is a Uint8Array. Never use string for key material. */

export type Bytes = Uint8Array;

/** Derived from the password. `kek` NEVER leaves the device. */
export interface DerivedKeys {
  /** Sent to the server for authentication. Server stores Argon2id(authKey). */
  authKey: Bytes;
  /** Key-encryption key, only used to wrap/unwrap the private key. Never leaves the device. */
  kek: Bytes;
}

export interface UserKeypair {
  /** X25519 private key, 32 bytes. */
  sk: Bytes;
  /** X25519 public key, 32 bytes. Stored in plaintext on the server. */
  pk: Bytes;
}

/** Symmetric blob: nonce/iv travels with the ciphertext, self-describing. */
export interface SealedBlob {
  nonce: Bytes;
  ciphertext: Bytes;
}

export interface EncryptRecordInput {
  walletKey: Bytes;
  walletId: string;
  recordId: string;
  keyVersion: number;
  schemaVersion: number;
  /** Object already validated with Zod in packages/schema. */
  payload: unknown;
  /**
   * Overrides the random nonce. Test-vector determinism only — production callers must omit
   * this and get a fresh `randomBytes(24)` on every write, per the spec.
   */
  nonce?: Bytes;
}

export interface EncryptedRecord {
  recordId: string;
  walletId: string;
  keyVersion: number;
  schemaVersion: number;
  nonce: Bytes;
  ciphertext: Bytes;
}

export interface DecryptRecordInput {
  walletKey: Bytes;
  record: EncryptedRecord;
}

export interface RotateResult {
  newWalletKey: Bytes;
  newKeyVersion: number;
  reencrypted: EncryptedRecord[];
  /** New wrappedKey for each remaining member, keyed by userId. */
  wrappedKeys: Record<string, Bytes>;
}

export interface EncryptedFile {
  /** fileKey wrapped with walletKey — goes inside the record payload, never stored separately. */
  wrappedFileKey: SealedBlob;
  nonce: Bytes;
  ciphertext: Bytes;
}

/** Thrown when the AAD does not match — a sign a ciphertext was swapped between records. */
export class AadMismatchError extends Error {
  constructor(message = 'AAD mismatch: this ciphertext does not belong to this record') {
    super(message);
    this.name = 'AadMismatchError';
  }
}

/** Thrown when decryption fails due to a wrong key (bad password, or access was revoked). */
export class DecryptionFailedError extends Error {
  constructor(message = 'Decryption failed: wrong key or corrupted data') {
    super(message);
    this.name = 'DecryptionFailedError';
  }
}
