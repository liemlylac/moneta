import { argon2idAsync } from '@noble/hashes/argon2.js';
import { concatBytes, randomBytes } from '@noble/hashes/utils.js';
import { AeadError, NONCE_LENGTH, open, seal, TAG_LENGTH } from './aead.js';
import { lp, text } from './encoding.js';
import type { UserRef } from './identity.js';
import { hkdf, label } from './kdf.js';

export const ESCROW_BLOB_VERSION = 0x02;
export const ESCROW_RECORD_VERSION = 2;
export const PEPPER_LENGTH = 32;
export const SEALED_PEPPER_VERSION = 0x02;
export const SEALED_PEPPER_LENGTH = 1 + NONCE_LENGTH + PEPPER_LENGTH + TAG_LENGTH;
export const OPAQUE_SESSION_KEY_LENGTH = 64;
// crypto-spec leaves salt_e's length open; 16 bytes is the RFC 9106 recommendation.
export const ESCROW_SALT_LENGTH = 16;
export const ESCROW_PASSWORD_MIN_LENGTH = 8;
// crypto-spec § Primitives: Argon2id m = 19456 KiB, t = 2, p = 1, 32 output bytes.
export const ESCROW_ARGON2ID = { m: 19456, t: 2, p: 1, dkLen: 32 } as const;
const ENTROPY_LENGTH = 16;

export class EscrowError extends Error {
  override readonly name = 'EscrowError';
}

export interface EscrowRecord {
  v: number;
  saltE: Uint8Array;
  escrowBlob: Uint8Array;
}

export interface Escrow {
  pepper: Uint8Array;
  record: EscrowRecord;
}

function checkLength(bytes: Uint8Array, length: number, name: string): void {
  if (bytes.length !== length) throw new EscrowError(`${name} must be ${String(length)} bytes`);
}

function checkEscrowPasswordShape(password: string): void {
  const normalized = password.normalize('NFKC');
  if (Array.from(normalized).length < ESCROW_PASSWORD_MIN_LENGTH)
    throw new EscrowError('escrow password needs at least 8 characters');
  if (/^\p{Nd}+$/u.test(normalized)) throw new EscrowError('escrow password cannot be digits only');
}

export function checkEscrowPassword(password: string, loginPassword: string): void {
  checkEscrowPasswordShape(password);
  if (password.normalize('NFKC') === loginPassword.normalize('NFKC'))
    throw new EscrowError('escrow password must differ from the login password');
}

export function generatePepper(): Uint8Array {
  return randomBytes(PEPPER_LENGTH);
}

function pepperKey(sessionKey: Uint8Array): Uint8Array {
  checkLength(sessionKey, OPAQUE_SESSION_KEY_LENGTH, 'session key');
  return hkdf(sessionKey, 'moneta:escrow-pepper:v2');
}

function pepperAad({ userId, serverName }: UserRef): Uint8Array {
  return lp(label('moneta:escrow-pepper:v2'), text(userId), text(serverName));
}

export function sealPepper(sessionKey: Uint8Array, pepper: Uint8Array, owner: UserRef): Uint8Array {
  checkLength(pepper, PEPPER_LENGTH, 'pepper');
  const { nonce, ciphertext } = seal(pepperKey(sessionKey), pepper, pepperAad(owner));
  return concatBytes(Uint8Array.of(SEALED_PEPPER_VERSION), nonce, ciphertext);
}

export function openSealedPepper(
  sessionKey: Uint8Array,
  sealed: Uint8Array,
  owner: UserRef,
): Uint8Array {
  checkLength(sealed, SEALED_PEPPER_LENGTH, 'sealed_pepper');
  if (sealed[0] !== SEALED_PEPPER_VERSION) throw new EscrowError('unknown sealed_pepper version');
  const key = pepperKey(sessionKey);
  try {
    return open(
      key,
      sealed.subarray(1, 1 + NONCE_LENGTH),
      sealed.subarray(1 + NONCE_LENGTH),
      pepperAad(owner),
    );
  } catch (error) {
    if (error instanceof AeadError) throw new EscrowError('sealed_pepper does not open');
    throw error;
  }
}

export function generateEscrowSalt(): Uint8Array {
  return randomBytes(ESCROW_SALT_LENGTH);
}

export async function stretchEscrowPassword(
  password: string,
  saltE: Uint8Array,
): Promise<Uint8Array> {
  if (password === '') throw new EscrowError('escrow password is empty');
  checkLength(saltE, ESCROW_SALT_LENGTH, 'salt_e');
  return argon2idAsync(text(password.normalize('NFKC')), saltE, ESCROW_ARGON2ID);
}

export function deriveEscrowKey(stretched: Uint8Array, pepper: Uint8Array): Uint8Array {
  checkLength(stretched, ESCROW_ARGON2ID.dkLen, 'stretched password');
  checkLength(pepper, PEPPER_LENGTH, 'pepper');
  return hkdf(concatBytes(stretched, pepper), 'moneta:escrow:v2');
}

function escrowAad({ userId, serverName }: UserRef): Uint8Array {
  return lp(label('moneta:escrow-blob:v2'), text(userId), text(serverName));
}

export function sealEscrow(escrowKey: Uint8Array, entropy: Uint8Array, owner: UserRef): Uint8Array {
  checkLength(entropy, ENTROPY_LENGTH, 'recovery key entropy');
  const { nonce, ciphertext } = seal(escrowKey, entropy, escrowAad(owner));
  return concatBytes(Uint8Array.of(ESCROW_BLOB_VERSION), nonce, ciphertext);
}

export function openEscrow(escrowKey: Uint8Array, blob: Uint8Array, owner: UserRef): Uint8Array {
  if (blob[0] !== ESCROW_BLOB_VERSION) throw new EscrowError('unknown escrow blob version');
  try {
    const entropy = open(
      escrowKey,
      blob.subarray(1, 1 + NONCE_LENGTH),
      blob.subarray(1 + NONCE_LENGTH),
      escrowAad(owner),
    );
    checkLength(entropy, ENTROPY_LENGTH, 'recovery key entropy');
    return entropy;
  } catch (error) {
    if (error instanceof AeadError)
      throw new EscrowError('escrow does not open with this password and pepper');
    throw error;
  }
}

export function escrowRecordKey({ userId, serverName }: UserRef): string {
  return `${userId}:${serverName}`;
}

// Also the password change: the server draws a new pepper for every pair (crypto-spec § Escrow).
export async function createEscrow(
  password: string,
  entropy: Uint8Array,
  owner: UserRef,
  pepper: Uint8Array,
): Promise<Escrow> {
  checkEscrowPasswordShape(password);
  checkLength(pepper, PEPPER_LENGTH, 'pepper');
  const saltE = generateEscrowSalt();
  const escrowKey = deriveEscrowKey(await stretchEscrowPassword(password, saltE), pepper);
  const escrowBlob = sealEscrow(escrowKey, entropy, owner);
  return { pepper, record: { v: ESCROW_RECORD_VERSION, saltE, escrowBlob } };
}

export async function restoreEscrow(
  password: string,
  pepper: Uint8Array,
  record: EscrowRecord,
  owner: UserRef,
): Promise<Uint8Array> {
  if (record.v !== ESCROW_RECORD_VERSION) throw new EscrowError('unknown escrow record version');
  const escrowKey = deriveEscrowKey(await stretchEscrowPassword(password, record.saltE), pepper);
  return openEscrow(escrowKey, record.escrowBlob, owner);
}

export async function changeEscrowPassword(
  oldPassword: string,
  newPassword: string,
  current: Escrow,
  owner: UserRef,
  newPepper: Uint8Array,
): Promise<Escrow> {
  const entropy = await restoreEscrow(oldPassword, current.pepper, current.record, owner);
  return createEscrow(newPassword, entropy, owner, newPepper);
}
