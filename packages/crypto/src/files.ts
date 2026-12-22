import { randomBytes } from '@noble/hashes/utils.js';
import { AeadError, KEY_LENGTH, NONCE_LENGTH, open, seal, TAG_LENGTH } from './aead.js';
import { lp, text, uint } from './encoding.js';
import { label } from './kdf.js';
import { RECORD_FORMAT } from './records.js';

// The referencing record's `format` selects the encFile / wrappedFileKey encryption
// (crypto-spec § Record format); this module implements format 1.
export interface FileKeyContext {
  spaceId: string;
  recordId: string;
  epoch: number;
  format: number;
}

export interface SealedBytes {
  nonce: Uint8Array;
  ciphertext: Uint8Array;
}

export type FileErrorCode = 'malformed' | 'unsupported_format' | 'bad_ciphertext';

export class FileError extends Error {
  override readonly name = 'FileError';
  constructor(readonly code: FileErrorCode) {
    super(`file rejected: ${code}`);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WRAPPED_KEY_LENGTH = KEY_LENGTH + TAG_LENGTH;
const NO_AAD = new Uint8Array(0);

export function generateFileKey(): Uint8Array {
  return randomBytes(KEY_LENGTH);
}

function checkFormat(format: number): void {
  if (!Number.isSafeInteger(format) || format < 1) throw new FileError('malformed');
  if (format > RECORD_FORMAT) throw new FileError('unsupported_format');
}

function checkKey(key: Uint8Array): void {
  if (key.length !== KEY_LENGTH) throw new FileError('malformed');
}

function checkSealed({ nonce, ciphertext }: SealedBytes, length?: number): void {
  const badLength =
    length === undefined ? ciphertext.length < TAG_LENGTH : ciphertext.length !== length;
  if (nonce.length !== NONCE_LENGTH || badLength) throw new FileError('malformed');
}

function openOrReject(key: Uint8Array, sealed: SealedBytes, aad: Uint8Array): Uint8Array {
  try {
    return open(key, sealed.nonce, sealed.ciphertext, aad);
  } catch (error) {
    if (error instanceof AeadError) throw new FileError('bad_ciphertext');
    throw error;
  }
}

export function fileKeyAad(ctx: FileKeyContext): Uint8Array {
  checkFormat(ctx.format);
  if (!UUID.test(ctx.spaceId) || !UUID.test(ctx.recordId)) throw new FileError('malformed');
  if (!Number.isSafeInteger(ctx.epoch) || ctx.epoch < 0) throw new FileError('malformed');
  return lp(label('moneta:file-key:v2'), text(ctx.spaceId), text(ctx.recordId), uint(ctx.epoch));
}

export function encryptFile(
  fileKey: Uint8Array,
  fileBytes: Uint8Array,
  format: number,
): SealedBytes {
  checkFormat(format);
  checkKey(fileKey);
  return seal(fileKey, fileBytes, NO_AAD);
}

export function decryptFile(fileKey: Uint8Array, encFile: SealedBytes, format: number): Uint8Array {
  checkFormat(format);
  checkKey(fileKey);
  checkSealed(encFile);
  return openOrReject(fileKey, encFile, NO_AAD);
}

export function wrapFileKey(
  recordKey: Uint8Array,
  fileKey: Uint8Array,
  ctx: FileKeyContext,
): SealedBytes {
  const aad = fileKeyAad(ctx);
  checkKey(recordKey);
  checkKey(fileKey);
  return seal(recordKey, fileKey, aad);
}

export function unwrapFileKey(
  recordKey: Uint8Array,
  wrapped: SealedBytes,
  ctx: FileKeyContext,
): Uint8Array {
  const aad = fileKeyAad(ctx);
  checkKey(recordKey);
  checkSealed(wrapped, WRAPPED_KEY_LENGTH);
  return openOrReject(recordKey, wrapped, aad);
}
