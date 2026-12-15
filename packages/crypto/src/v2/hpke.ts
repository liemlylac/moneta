import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { expand, extract } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, randomBytes } from '@noble/hashes/utils.js';
import { lp, text, uint } from './encoding.js';
import { label } from './kdf.js';

// RFC 9180 base mode, suite DHKEM(X25519, HKDF-SHA256) / HKDF-SHA256 / ChaCha20-Poly1305.
const KEM_ID = Uint8Array.of(0x00, 0x20);
const KDF_ID = Uint8Array.of(0x00, 0x01);
const AEAD_ID = Uint8Array.of(0x00, 0x03);
const KEM_SUITE = concatBytes(text('KEM'), KEM_ID);
const HPKE_SUITE = concatBytes(text('HPKE'), KEM_ID, KDF_ID, AEAD_ID);
const VERSION = text('HPKE-v1');
const EMPTY = new Uint8Array(0);
const MODE_BASE = Uint8Array.of(0x00);

export const ENC_LENGTH = 32;

export class HpkeError extends Error {
  override readonly name = 'HpkeError';
}

function labeledExtract(
  suite: Uint8Array,
  salt: Uint8Array,
  name: string,
  ikm: Uint8Array,
): Uint8Array {
  return extract(sha256, concatBytes(VERSION, suite, text(name), ikm), salt);
}

function labeledExpand(
  suite: Uint8Array,
  prk: Uint8Array,
  name: string,
  info: Uint8Array,
  length: number,
) {
  const prefix = Uint8Array.of(length >> 8, length & 0xff);
  return expand(sha256, prk, concatBytes(prefix, VERSION, suite, text(name), info), length);
}

export function deriveKeyPair(ikm: Uint8Array): { secretKey: Uint8Array; publicKey: Uint8Array } {
  const prk = labeledExtract(KEM_SUITE, EMPTY, 'dkp_prk', ikm);
  const secretKey = labeledExpand(KEM_SUITE, prk, 'sk', EMPTY, 32);
  return { secretKey, publicKey: x25519.getPublicKey(secretKey) };
}

function dh(secretKey: Uint8Array, publicKey: Uint8Array): Uint8Array {
  try {
    return x25519.getSharedSecret(secretKey, publicKey);
  } catch {
    throw new HpkeError('invalid public key');
  }
}

function sharedSecret(dhResult: Uint8Array, enc: Uint8Array, pkR: Uint8Array): Uint8Array {
  const prk = labeledExtract(KEM_SUITE, EMPTY, 'eae_prk', dhResult);
  return labeledExpand(KEM_SUITE, prk, 'shared_secret', concatBytes(enc, pkR), 32);
}

export function keySchedule(
  shared: Uint8Array,
  info: Uint8Array,
): { key: Uint8Array; baseNonce: Uint8Array } {
  const pskIdHash = labeledExtract(HPKE_SUITE, EMPTY, 'psk_id_hash', EMPTY);
  const infoHash = labeledExtract(HPKE_SUITE, EMPTY, 'info_hash', info);
  const context = concatBytes(MODE_BASE, pskIdHash, infoHash);
  const secret = labeledExtract(HPKE_SUITE, shared, 'secret', EMPTY);
  return {
    key: labeledExpand(HPKE_SUITE, secret, 'key', context, 32),
    baseNonce: labeledExpand(HPKE_SUITE, secret, 'base_nonce', context, 12),
  };
}

export interface HpkeSealed {
  enc: Uint8Array;
  ciphertext: Uint8Array;
}

/** Single-shot seal (sequence number 0). `ephemeralSecret` exists for the RFC vectors only. */
export function sealBase(
  pkR: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
  ephemeralSecret: Uint8Array = randomBytes(32),
): HpkeSealed {
  const enc = x25519.getPublicKey(ephemeralSecret);
  const { key, baseNonce } = keySchedule(sharedSecret(dh(ephemeralSecret, pkR), enc, pkR), info);
  return { enc, ciphertext: chacha20poly1305(key, baseNonce, aad).encrypt(plaintext) };
}

export function openBase(
  skR: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  enc: Uint8Array,
  ciphertext: Uint8Array,
): Uint8Array {
  if (enc.length !== ENC_LENGTH) throw new HpkeError('enc must be 32 bytes');
  const pkR = x25519.getPublicKey(skR);
  const { key, baseNonce } = keySchedule(sharedSecret(dh(skR, enc), enc, pkR), info);
  try {
    return chacha20poly1305(key, baseNonce, aad).decrypt(ciphertext);
  } catch {
    throw new HpkeError('decryption failed');
  }
}

export interface SpaceKeyInfo {
  spaceId: string;
  epoch: number;
  userId: string;
  serverName: string;
}

export function spaceKeyInfo({ spaceId, epoch, userId, serverName }: SpaceKeyInfo): Uint8Array {
  return lp(
    label('moneta:space-key:v2'),
    text(spaceId),
    uint(epoch),
    text(userId),
    text(serverName),
  );
}

export function sealKey(
  recipientUekPub: Uint8Array,
  info: Uint8Array,
  key: Uint8Array,
): HpkeSealed {
  return sealBase(recipientUekPub, info, EMPTY, key);
}

export function openKey(
  uekSecret: Uint8Array,
  info: Uint8Array,
  enc: Uint8Array,
  ciphertext: Uint8Array,
) {
  return openBase(uekSecret, info, EMPTY, enc, ciphertext);
}
