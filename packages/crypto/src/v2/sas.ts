import { equalBytes } from '@noble/ciphers/utils.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, randomBytes } from '@noble/hashes/utils.js';
import { base64url } from './dpop.js';
import { lp, optional, text } from './encoding.js';
import {
  crossSignCodec,
  signObject,
  type CrossSign,
  type KeyPair,
  type UserRef,
} from './identity.js';
import { hkdf, label } from './kdf.js';

export class SasError extends Error {
  override readonly name = 'SasError';
}

// Copied verbatim from docs/crypto-spec.md § SAS and QR, one row per column of 16.
const EMOJI_ROWS = [
  '🐶 dog, 🐱 cat, 🐭 mouse, 🐰 rabbit, 🦊 fox, 🐻 bear, 🐼 panda, 🐯 tiger, 🦁 lion, 🐮 cow, 🐷 pig, 🐸 frog, 🐵 monkey, 🐔 chicken, 🐧 penguin, 🦆 duck',
  '🦉 owl, 🐴 horse, 🐝 bee, 🦋 butterfly, 🐢 turtle, 🐍 snake, 🐙 octopus, 🐬 dolphin, 🐳 whale, 🦀 crab, 🌵 cactus, 🌲 tree, 🌻 sunflower, 🍁 leaf, 🍄 mushroom, 🌙 moon',
  '⭐ star, ☀️ sun, 🌈 rainbow, ❄️ snowflake, 🔥 fire, 💧 droplet, 🍎 apple, 🍌 banana, 🍇 grapes, 🍉 watermelon, 🥭 mango, 🍋 lemon, 🥕 carrot, 🌽 corn, 🍜 noodles, 🍕 pizza',
  '🎂 cake, ☕ coffee, ⚽ football, 🎸 guitar, 🥁 drum, 🎈 balloon, 🎁 gift, 🔑 key, 🔒 lock, ⏰ clock, 💡 light bulb, 📚 books, ✂️ scissors, 🚲 bicycle, 🛵 scooter, 🚀 rocket',
];

export interface SasEmoji {
  emoji: string;
  name: string;
}

export const SAS_EMOJI: readonly SasEmoji[] = EMOJI_ROWS.flatMap((row) =>
  row.split(', ').map((entry) => {
    const space = entry.indexOf(' ');
    return { emoji: entry.slice(0, space), name: entry.slice(space + 1) };
  }),
);

export const SAS_LENGTH = 6;
export const QR_SECRET_LENGTH = 16;
const KEY_LENGTH = 32;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface SasParticipant extends UserRef {
  umkPub: Uint8Array;
}

function requireTransactionId(transactionId: string): void {
  if (!UUID.test(transactionId)) throw new SasError('malformed transaction_id');
}

function requireKey(key: Uint8Array, what: string): void {
  if (key.length !== KEY_LENGTH) throw new SasError(`${what} must be 32 bytes`);
}

function requireParticipant(p: SasParticipant): void {
  if (!crossSignCodec.valid(p)) throw new SasError('malformed participant');
}

export function generateSasKeyPair(): KeyPair {
  const secretKey = x25519.utils.randomSecretKey();
  return { secretKey, publicKey: x25519.getPublicKey(secretKey) };
}

export function sasCommitment(transactionId: string, epkA: Uint8Array): Uint8Array {
  requireTransactionId(transactionId);
  requireKey(epkA, 'epk_A');
  return sha256(lp(label('moneta:sas-commit:v2'), text(transactionId), epkA));
}

export function checkSasCommitment(
  transactionId: string,
  epkA: Uint8Array,
  commitment: Uint8Array,
): boolean {
  return (
    commitment.length === KEY_LENGTH && equalBytes(sasCommitment(transactionId, epkA), commitment)
  );
}

export interface SasInput {
  transactionId: string;
  ownSecret: Uint8Array;
  epkA: Uint8Array;
  epkB: Uint8Array;
  a: SasParticipant;
  b: SasParticipant;
  /** Required on B's side: the commitment A sent in message 1. */
  commitment?: Uint8Array;
}

export function deriveSas(input: SasInput): Uint8Array {
  const { transactionId, ownSecret, epkA, epkB, a, b, commitment } = input;
  requireTransactionId(transactionId);
  requireKey(ownSecret, 'secret key');
  requireKey(epkA, 'epk_A');
  requireKey(epkB, 'epk_B');
  requireParticipant(a);
  requireParticipant(b);
  // A reflected key would let a relay complete the exchange with each side alone.
  if (equalBytes(epkA, epkB)) throw new SasError('epk_A equals epk_B');
  const own = x25519.getPublicKey(ownSecret);
  let peer: Uint8Array;
  if (equalBytes(own, epkA)) {
    peer = epkB;
  } else if (equalBytes(own, epkB)) {
    if (commitment === undefined || !checkSasCommitment(transactionId, epkA, commitment)) {
      throw new SasError('commitment mismatch');
    }
    peer = epkA;
  } else {
    throw new SasError('secret key matches neither epk');
  }
  let shared: Uint8Array;
  try {
    shared = x25519.getSharedSecret(ownSecret, peer);
  } catch {
    throw new SasError('invalid ephemeral key');
  }
  const context = [
    text(transactionId),
    epkA,
    epkB,
    ...[a, b].flatMap((p) => [text(p.userId), text(p.serverName), p.umkPub]),
  ];
  return hkdf(shared, 'moneta:sas:v2', { context, length: SAS_LENGTH });
}

function sasBits(sas: Uint8Array): number {
  if (sas.length !== SAS_LENGTH) throw new SasError('sas must be 6 bytes');
  return sas.reduce((n, byte) => n * 256 + byte, 0);
}

function groups(sas: Uint8Array, width: number, count: number): number[] {
  const n = sasBits(sas);
  const mask = 2 ** width;
  return Array.from(
    { length: count },
    (_, i) => Math.floor(n / 2 ** (SAS_LENGTH * 8 - width * (i + 1))) % mask,
  );
}

export function sasEmojiIndices(sas: Uint8Array): number[] {
  return groups(sas, 6, 7);
}

export function sasEmoji(sas: Uint8Array): SasEmoji[] {
  return sasEmojiIndices(sas).map((i) => SAS_EMOJI[i] as SasEmoji);
}

export function sasDigits(sas: Uint8Array): number[] {
  return groups(sas, 13, 3).map((g) => g + 1000);
}

export function crossSignVerified(
  other: SasParticipant,
  umkSecret: Uint8Array,
): { crossSign: CrossSign; signature: Uint8Array } {
  const crossSign: CrossSign = {
    userId: other.userId,
    serverName: other.serverName,
    umkPub: other.umkPub,
  };
  return { crossSign, signature: signObject(crossSignCodec, crossSign, umkSecret) };
}

export interface VerifyQr extends SasParticipant {
  transactionId: string;
  otherUmkPub?: Uint8Array;
  secret: Uint8Array;
}

const QR_FORMAT = 0x02;
const QR_TYPE_VERIFY = 0x02;
const VERIFY_URI = 'moneta://verify/';

function requireVerifyQr(qr: VerifyQr): void {
  requireTransactionId(qr.transactionId);
  requireParticipant(qr);
  if (qr.otherUmkPub !== undefined) requireKey(qr.otherUmkPub, 'other_umk_pub');
  if (qr.secret.length !== QR_SECRET_LENGTH) throw new SasError('malformed qr secret');
}

export function newQrSecret(): Uint8Array {
  return randomBytes(QR_SECRET_LENGTH);
}

export function encodeVerifyQr(qr: VerifyQr): string {
  requireVerifyQr(qr);
  const object = lp(
    text(qr.transactionId),
    text(qr.userId),
    text(qr.serverName),
    qr.umkPub,
    optional(qr.otherUmkPub),
    qr.secret,
  );
  return VERIFY_URI + base64url(concatBytes(Uint8Array.of(QR_FORMAT, QR_TYPE_VERIFY), object));
}

function fromBase64Url(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new SasError('invalid base64url');
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

function splitLp(bytes: Uint8Array): Uint8Array[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fields: Uint8Array[] = [];
  for (let at = 0; at < bytes.length;) {
    if (at + 4 > bytes.length) throw new SasError('truncated qr');
    const end = at + 4 + view.getUint32(at, false);
    if (end > bytes.length) throw new SasError('truncated qr');
    fields.push(bytes.slice(at + 4, end));
    at = end;
  }
  return fields;
}

export function decodeVerifyQr(uri: string): VerifyQr {
  if (!uri.startsWith(VERIFY_URI)) throw new SasError('not a verify qr');
  const bytes = fromBase64Url(uri.slice(VERIFY_URI.length));
  if (bytes[0] !== QR_FORMAT || bytes[1] !== QR_TYPE_VERIFY) throw new SasError('unknown qr type');
  const fields = splitLp(bytes.subarray(2));
  if (fields.length !== 6) throw new SasError('malformed qr');
  const [transactionId, userId, serverName, umkPub, other, secret] = fields as [
    Uint8Array,
    Uint8Array,
    Uint8Array,
    Uint8Array,
    Uint8Array,
    Uint8Array,
  ];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let otherUmkPub: Uint8Array | undefined;
  if (other.length === 1 && other[0] === 0x00) otherUmkPub = undefined;
  else if (other[0] === 0x01) otherUmkPub = other.slice(1);
  else throw new SasError('malformed optional field');
  let qr: VerifyQr;
  try {
    qr = {
      transactionId: decoder.decode(transactionId),
      userId: decoder.decode(userId),
      serverName: decoder.decode(serverName),
      umkPub,
      secret,
      ...(otherUmkPub === undefined ? {} : { otherUmkPub }),
    };
  } catch {
    throw new SasError('malformed qr text');
  }
  requireVerifyQr(qr);
  return qr;
}

export type VerifyQrScan =
  { ok: true; mutual: boolean } | { ok: false; reason: 'umk_mismatch' | 'not_my_umk' };

export function checkVerifyQr(
  qr: VerifyQr,
  knownUmkPub: Uint8Array,
  ownUmkPub: Uint8Array,
): VerifyQrScan {
  if (!equalBytes(qr.umkPub, knownUmkPub)) return { ok: false, reason: 'umk_mismatch' };
  if (qr.otherUmkPub === undefined) return { ok: true, mutual: false };
  if (!equalBytes(qr.otherUmkPub, ownUmkPub)) return { ok: false, reason: 'not_my_umk' };
  return { ok: true, mutual: true };
}

export function verifyQrSecretReturned(qr: VerifyQr, returned: Uint8Array): boolean {
  return (
    qr.otherUmkPub !== undefined &&
    returned.length === QR_SECRET_LENGTH &&
    equalBytes(qr.secret, returned)
  );
}
