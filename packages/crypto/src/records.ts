import { sha256 } from '@noble/hashes/sha2.js';
import { NONCE_LENGTH, open, seal, TAG_LENGTH } from './aead.js';
import { ES256_SIGNATURE_LENGTH, verifyEs256, type DeviceKeyStore } from './device-keystore.js';
import { base64url } from './dpop.js';
import { lp, pad, text, uint } from './encoding.js';
import { verifyDeviceHistory, verifyLiveDeviceCert } from './device-history.js';
import type { DeviceCert, UserRef } from './identity.js';
import { label } from './kdf.js';
import { parseInner, validInner } from './record-inner.js';
import {
  withinRevocationCutoff,
  type DeviceRevocation,
  type RevocationIndex,
} from './revocation.js';

export const MAX_VERSION = 2 ** 31 - 1;
const MAX_SCHEMA_VERSION = 32_767;
export const RECORD_FORMAT = 1;
const MAX_FORMAT = 32_767;
export const GENESIS_PREV_HASH = new Uint8Array(32);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface RecordHeader {
  spaceId: string;
  recordId: string;
  epoch: number;
  schemaVersion: number;
  authorDeviceId: string;
  version: number;
  devSeq: number;
  prevHash: Uint8Array;
}

export interface RecordEnvelope extends RecordHeader {
  format: number;
  nonce: Uint8Array;
  ciphertext: Uint8Array;
  signature: Uint8Array;
}

export interface KeyringHead {
  recordId: string;
  version: number;
  hash: string;
}

export interface RecordInner {
  payload: unknown;
  deleted: boolean;
  seen: Record<string, number>;
  keyringHead: KeyringHead | null;
}

export type RecordErrorCode =
  | 'malformed'
  | 'bad_signature'
  | 'bad_device_cert'
  | 'revoked_device'
  | 'untrusted_author'
  | 'no_write_rights'
  | 'bad_ciphertext'
  | 'bad_payload'
  | 'rollback'
  | 'equivocation';

export class RecordError extends Error {
  override readonly name = 'RecordError';
  constructor(readonly code: RecordErrorCode) {
    super(`record rejected: ${code}`);
  }
}

const inRange = (n: number, min: number, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(n) && n >= min && n <= max;

function validHeader(h: RecordHeader): boolean {
  return (
    UUID.test(h.spaceId) &&
    UUID.test(h.recordId) &&
    UUID.test(h.authorDeviceId) &&
    inRange(h.epoch, 0) &&
    inRange(h.schemaVersion, 0, MAX_SCHEMA_VERSION) &&
    inRange(h.version, 1, MAX_VERSION) &&
    inRange(h.devSeq, 1) &&
    h.prevHash.length === 32 &&
    (h.devSeq !== 1 || h.prevHash.every((b) => b === 0))
  );
}

export function recordAad(h: RecordHeader): Uint8Array {
  if (!validHeader(h)) throw new RecordError('malformed');
  return lp(
    text(h.spaceId),
    text(h.recordId),
    uint(h.epoch),
    uint(h.schemaVersion),
    text(h.authorDeviceId),
    uint(h.version),
    uint(h.devSeq),
    h.prevHash,
  );
}

function signedFromHash(
  format: number,
  aad: Uint8Array,
  nonce: Uint8Array,
  ciphertextHash: Uint8Array,
): Uint8Array {
  if (!inRange(format, 1, MAX_FORMAT)) throw new RecordError('malformed');
  return lp(label('moneta:record:v2'), uint(format), aad, nonce, ciphertextHash);
}

export function recordSigningInput(
  format: number,
  aad: Uint8Array,
  nonce: Uint8Array,
  ciphertext: Uint8Array,
): Uint8Array {
  return signedFromHash(format, aad, nonce, sha256(ciphertext));
}

export async function encryptRecord(
  header: RecordHeader,
  inner: RecordInner,
  key: Uint8Array,
  store: DeviceKeyStore,
): Promise<RecordEnvelope> {
  const aad = recordAad(header);
  const canonical = {
    payload: inner.payload,
    deleted: inner.deleted,
    seen: inner.seen,
    keyringHead: inner.keyringHead,
  };
  if (!validInner(canonical)) throw new RecordError('bad_payload');
  const { nonce, ciphertext } = seal(key, pad(text(JSON.stringify(canonical))), aad);
  const signature = await store.sign(recordSigningInput(RECORD_FORMAT, aad, nonce, ciphertext));
  if (signature.length !== ES256_SIGNATURE_LENGTH) throw new RecordError('bad_signature');
  return { ...header, format: RECORD_FORMAT, nonce, ciphertext, signature };
}

export type UmkTrust = 'verified' | 'pinned' | 'untrusted';

export interface RecordAuthor extends UserRef {
  umkPub: Uint8Array;
  trust: UmkTrust;
}

export interface AuthorContext {
  cert: DeviceCert;
  certSig: Uint8Array;
  historyRevocation?: DeviceRevocation;
  author: RecordAuthor;
  revocation?: RevocationIndex;
}

export interface VerifyRecordContext extends AuthorContext {
  canWrite(author: UserRef, epoch: number): boolean;
  keys: readonly Uint8Array[];
}

export interface VerifiedRecord {
  status: 'verified';
  inner: RecordInner;
  keyIndex: number;
}

// crypto-spec § Record format: a valid record at a newer format is held, never decrypted.
export interface NewerFormatRecord {
  status: 'newer_format';
  format: number;
}

export type RecordReading = VerifiedRecord | NewerFormatRecord;

function verifyAuthorship(link: StubEnvelope, aad: Uint8Array, ctx: AuthorContext): void {
  if (!(ctx.cert instanceof Object) || !(ctx.certSig instanceof Uint8Array))
    throw new RecordError('bad_device_cert');
  const signed = signedFromHash(link.format, aad, link.nonce, link.ciphertextHash);
  if (!verifyEs256(ctx.cert.dskPub, signed, link.signature)) throw new RecordError('bad_signature');

  const { author, historyRevocation } = ctx;
  const expected = { ...author, deviceId: link.authorDeviceId };
  if (historyRevocation !== undefined) {
    if (!verifyDeviceHistory({ ...ctx, historyRevocation }, expected))
      throw new RecordError('bad_device_cert');
    const limit = historyRevocation.cutoffs.find((c) => c.spaceId === link.spaceId);
    if (link.devSeq > (limit?.devSeq ?? 0)) throw new RecordError('revoked_device');
  } else if (!verifyLiveDeviceCert(ctx, expected)) throw new RecordError('bad_device_cert');

  if (ctx.revocation && !withinRevocationCutoff(ctx.revocation, author, link.spaceId, link))
    throw new RecordError('revoked_device');

  if (author.trust !== 'verified' && author.trust !== 'pinned')
    throw new RecordError('untrusted_author');
}

// Order fixed by crypto-spec § Records: signature, device cert (revocation cutoff), author UMK,
// write rights, format, AEAD.
export function verifyRecord(record: RecordEnvelope, ctx: VerifyRecordContext): RecordReading {
  if (
    record.nonce.length !== NONCE_LENGTH ||
    record.ciphertext.length < TAG_LENGTH ||
    record.signature.length !== ES256_SIGNATURE_LENGTH
  )
    throw new RecordError('malformed');
  const aad = recordAad(record);
  verifyAuthorship(stubOf(record), aad, ctx);

  const { userId, serverName } = ctx.author;
  if (!ctx.canWrite({ userId, serverName }, record.epoch)) throw new RecordError('no_write_rights');
  if (record.format > RECORD_FORMAT) return { status: 'newer_format', format: record.format };

  for (const [keyIndex, key] of ctx.keys.entries()) {
    let plaintext: Uint8Array;
    try {
      plaintext = open(key, record.nonce, record.ciphertext, aad);
    } catch {
      continue;
    }
    return { status: 'verified', inner: parseInner(plaintext), keyIndex };
  }
  throw new RecordError('bad_ciphertext');
}

export function checkRollback(heldVersion: number | undefined, incoming: number): void {
  if (!inRange(incoming, 1, MAX_VERSION)) throw new RecordError('malformed');
  if (heldVersion !== undefined && incoming < heldVersion) throw new RecordError('rollback');
}

export function recordHash(
  header: RecordHeader & { format: number },
  nonce: Uint8Array,
  ciphertextHash: Uint8Array,
): Uint8Array {
  if (ciphertextHash.length !== 32) throw new RecordError('malformed');
  return sha256(signedFromHash(header.format, recordAad(header), nonce, ciphertextHash));
}

export interface ChainLink extends RecordHeader {
  format: number;
  nonce: Uint8Array;
  ciphertextHash: Uint8Array;
}

export function chainLinkOf(record: RecordEnvelope): ChainLink {
  return { ...record, ciphertextHash: sha256(record.ciphertext) };
}

export function keyringHeadOf(link: ChainLink): KeyringHead {
  const hash = base64url(recordHash(link, link.nonce, link.ciphertextHash));
  return { recordId: link.recordId, version: link.version, hash };
}

export interface StubEnvelope extends ChainLink {
  signature: Uint8Array;
}

export function stubOf(record: RecordEnvelope): StubEnvelope {
  const { ciphertext, ...rest } = record;
  return { ...rest, ciphertextHash: sha256(ciphertext) };
}

// crypto-spec § Integrity rule 2: a stub with no row is checked without membership at its epoch.
export function verifyStub(stub: StubEnvelope, ctx: AuthorContext): ChainLink {
  const aad = recordAad(stub);
  if (
    stub.nonce.length !== NONCE_LENGTH ||
    stub.ciphertextHash.length !== 32 ||
    stub.signature.length !== ES256_SIGNATURE_LENGTH
  )
    throw new RecordError('malformed');
  verifyAuthorship(stub, aad, ctx);
  const { signature: _signature, ...link } = stub;
  return link;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

// crypto-spec § Integrity rule 3: next.prev_hash must be record_hash of the device's dev_seq - 1.
export function checkChainLink(prev: ChainLink, next: RecordHeader): void {
  const linked =
    prev.spaceId === next.spaceId &&
    prev.authorDeviceId === next.authorDeviceId &&
    next.devSeq === prev.devSeq + 1 &&
    sameBytes(next.prevHash, recordHash(prev, prev.nonce, prev.ciphertextHash));
  if (!linked) throw new RecordError('equivocation');
}
