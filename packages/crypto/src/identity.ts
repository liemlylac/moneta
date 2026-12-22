import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import type { SecurityLevel } from './device-keystore.js';
import { lp, text, uint } from './encoding.js';
import { label, type Label } from './kdf.js';

export interface KeyPair {
  secretKey: Uint8Array;
  publicKey: Uint8Array;
}

export interface UserKeys {
  umk: KeyPair;
  uek: KeyPair;
}

export function generateUserKeys(): UserKeys {
  const umkSecret = ed25519.utils.randomSecretKey();
  const uekSecret = x25519.utils.randomSecretKey();
  return {
    umk: { secretKey: umkSecret, publicKey: ed25519.getPublicKey(umkSecret) },
    uek: { secretKey: uekSecret, publicKey: x25519.getPublicKey(uekSecret) },
  };
}

export interface UserRef {
  userId: string;
  serverName: string;
}

export interface DeviceCert extends UserRef {
  deviceId: string;
  dskPub: Uint8Array;
  securityLevel: SecurityLevel;
  createdAt: number;
}

export interface UekBinding extends UserRef {
  uekPub: Uint8Array;
}

export interface CrossSign extends UserRef {
  umkPub: Uint8Array;
}

export interface HandleClaim extends UserRef {
  username: string;
  issuedAt: number;
}

export type VerifyResult = { ok: true } | { ok: false; reason: 'malformed' | 'bad_signature' };

const USER_ID = /^u_[a-z2-7]+$/;
const SERVER_NAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[1-9][0-9]{0,4})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const USERNAME = /^[a-z0-9._-]{3,32}$/;
const SECURITY_LEVELS: readonly string[] = [
  'strongbox',
  'secure-enclave',
  'tee',
  'os-keychain',
  'software',
];

function validUser({ userId, serverName }: UserRef): boolean {
  return USER_ID.test(userId) && SERVER_NAME.test(serverName) && !serverName.endsWith(':443');
}

const validTime = (t: number) => Number.isSafeInteger(t) && t >= 0;

function encodeUser({ userId, serverName }: UserRef): Uint8Array[] {
  return [text(userId), text(serverName)];
}

interface Codec<T> {
  label: Label;
  valid(value: T): boolean;
  encode(value: T): Uint8Array;
}

export const deviceCertCodec: Codec<DeviceCert> = {
  label: 'moneta:device-cert:v2',
  valid: (c) =>
    validUser(c) &&
    UUID.test(c.deviceId) &&
    c.dskPub.length === 65 &&
    c.dskPub[0] === 0x04 &&
    SECURITY_LEVELS.includes(c.securityLevel) &&
    validTime(c.createdAt),
  encode: (c) =>
    lp(...encodeUser(c), text(c.deviceId), c.dskPub, text(c.securityLevel), uint(c.createdAt)),
};

export const uekBindingCodec: Codec<UekBinding> = {
  label: 'moneta:uek:v2',
  valid: (b) => validUser(b) && b.uekPub.length === 32,
  encode: (b) => lp(...encodeUser(b), b.uekPub),
};

export const crossSignCodec: Codec<CrossSign> = {
  label: 'moneta:cross-sign:v2',
  valid: (c) => validUser(c) && c.umkPub.length === 32,
  encode: (c) => lp(...encodeUser(c), c.umkPub),
};

export const handleClaimCodec: Codec<HandleClaim> = {
  label: 'moneta:handle:v2',
  valid: (h) =>
    validUser(h) &&
    USERNAME.test(h.username) &&
    h.username === h.username.normalize('NFKC') &&
    validTime(h.issuedAt),
  encode: (h) => lp(text(h.userId), text(h.username), text(h.serverName), uint(h.issuedAt)),
};

export class IdentityError extends Error {
  override readonly name = 'IdentityError';
}

export function signObject<T>(codec: Codec<T>, value: T, umkSecret: Uint8Array): Uint8Array {
  if (!codec.valid(value)) throw new IdentityError(`malformed ${codec.label}`);
  return ed25519.sign(lp(label(codec.label), codec.encode(value)), umkSecret);
}

export function verifyObject<T>(
  codec: Codec<T>,
  value: T,
  signature: Uint8Array,
  umkPub: Uint8Array,
): VerifyResult {
  if (!codec.valid(value) || signature.length !== 64 || umkPub.length !== 32) {
    return { ok: false, reason: 'malformed' };
  }
  try {
    if (ed25519.verify(signature, lp(label(codec.label), codec.encode(value)), umkPub))
      return { ok: true };
  } catch {
    return { ok: false, reason: 'bad_signature' };
  }
  return { ok: false, reason: 'bad_signature' };
}

export function umkFingerprint(user: UserRef, umkPub: Uint8Array): Uint8Array {
  return sha256(lp(label('moneta:umk-fp:v2'), ...encodeUser(user), umkPub));
}

export interface Pin extends UserRef {
  umkPub: Uint8Array;
}

export type PinCheck = 'first_use' | 'match' | 'changed';

export function checkPin(pinned: Pin | undefined, presented: Pin): PinCheck {
  if (pinned === undefined) return 'first_use';
  if (pinned.userId !== presented.userId || pinned.serverName !== presented.serverName) {
    throw new IdentityError('pin is for another user');
  }
  const same =
    pinned.umkPub.length === presented.umkPub.length &&
    pinned.umkPub.every((b, i) => b === presented.umkPub[i]);
  return same ? 'match' : 'changed';
}
