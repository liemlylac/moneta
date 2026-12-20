import { describe, expect, it } from 'vitest';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { lp, text, uint } from '../../src/v2/encoding.js';
import {
  decryptFile,
  encryptFile,
  FileError,
  fileKeyAad,
  generateFileKey,
  unwrapFileKey,
  wrapFileKey,
  type FileKeyContext,
} from '../../src/v2/files.js';

const ctx: FileKeyContext = {
  spaceId: '01890a5d-ac96-774b-bcce-b302099a8057',
  recordId: '01890a5d-ac96-774b-bcce-b302099a8058',
  epoch: 3,
  format: 1,
};
const recordKey = randomBytes(32);

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof FileError) return error.code;
    throw error;
  }
  return undefined;
}

describe('generateFileKey', () => {
  it('returns 32 fresh random bytes', () => {
    expect(generateFileKey()).toHaveLength(32);
    expect(generateFileKey()).not.toEqual(generateFileKey());
  });
});

describe('fileKeyAad', () => {
  it('is lp("moneta:file-key:v2", space_id, record_id, epoch)', () => {
    expect(fileKeyAad(ctx)).toEqual(
      lp(text('moneta:file-key:v2'), text(ctx.spaceId), text(ctx.recordId), uint(ctx.epoch)),
    );
  });

  it('rejects malformed ids and epochs', () => {
    expect(code(() => fileKeyAad({ ...ctx, spaceId: 'not-a-uuid' }))).toBe('malformed');
    expect(code(() => fileKeyAad({ ...ctx, recordId: ctx.recordId.toUpperCase() }))).toBe(
      'malformed',
    );
    expect(code(() => fileKeyAad({ ...ctx, epoch: -1 }))).toBe('malformed');
    expect(code(() => fileKeyAad({ ...ctx, epoch: 1.5 }))).toBe('malformed');
  });

  it('rejects format 0 and formats newer than supported', () => {
    expect(code(() => fileKeyAad({ ...ctx, format: 0 }))).toBe('malformed');
    expect(code(() => fileKeyAad({ ...ctx, format: 2 }))).toBe('unsupported_format');
  });
});

describe('encryptFile / decryptFile', () => {
  const fileKey = generateFileKey();
  const bytes = randomBytes(1000);

  it('round-trips, with a fresh nonce each time', () => {
    const a = encryptFile(fileKey, bytes, 1);
    const b = encryptFile(fileKey, bytes, 1);
    expect(a.nonce).toHaveLength(24);
    expect(a.nonce).not.toEqual(b.nonce);
    expect(decryptFile(fileKey, a, 1)).toEqual(bytes);
    expect(decryptFile(fileKey, encryptFile(fileKey, new Uint8Array(0), 1), 1)).toHaveLength(0);
  });

  it('is plain XChaCha20-Poly1305 under fileKey with no AAD', () => {
    const enc = encryptFile(fileKey, bytes, 1);
    expect(xchacha20poly1305(fileKey, enc.nonce).decrypt(enc.ciphertext)).toEqual(bytes);
  });

  it('fails under another key or a tampered ciphertext', () => {
    const enc = encryptFile(fileKey, bytes, 1);
    expect(code(() => decryptFile(generateFileKey(), enc, 1))).toBe('bad_ciphertext');
    const tampered = enc.ciphertext.slice();
    tampered[0] = (tampered[0] ?? 0) ^ 1;
    expect(code(() => decryptFile(fileKey, { ...enc, ciphertext: tampered }, 1))).toBe(
      'bad_ciphertext',
    );
  });

  it('rejects malformed keys, nonces, ciphertexts and formats', () => {
    const enc = encryptFile(fileKey, bytes, 1);
    expect(code(() => encryptFile(randomBytes(16), bytes, 1))).toBe('malformed');
    expect(code(() => encryptFile(fileKey, bytes, 2))).toBe('unsupported_format');
    expect(code(() => decryptFile(fileKey, enc, 0))).toBe('malformed');
    expect(code(() => decryptFile(fileKey, enc, 2))).toBe('unsupported_format');
    expect(code(() => decryptFile(randomBytes(31), enc, 1))).toBe('malformed');
    expect(code(() => decryptFile(fileKey, { ...enc, nonce: randomBytes(12) }, 1))).toBe(
      'malformed',
    );
    expect(code(() => decryptFile(fileKey, { ...enc, ciphertext: randomBytes(15) }, 1))).toBe(
      'malformed',
    );
  });
});

describe('wrapFileKey / unwrapFileKey', () => {
  const fileKey = generateFileKey();

  it('round-trips under the record key, spec AAD and a fresh nonce', () => {
    const wrapped = wrapFileKey(recordKey, fileKey, ctx);
    expect(wrapped.ciphertext).toHaveLength(48);
    expect(wrapFileKey(recordKey, fileKey, ctx).nonce).not.toEqual(wrapped.nonce);
    expect(unwrapFileKey(recordKey, wrapped, ctx)).toEqual(fileKey);
    expect(
      xchacha20poly1305(recordKey, wrapped.nonce, fileKeyAad(ctx)).decrypt(wrapped.ciphertext),
    ).toEqual(fileKey);
  });

  it('fails under another record id, space id or epoch', () => {
    const wrapped = wrapFileKey(recordKey, fileKey, ctx);
    const otherRecord = { ...ctx, recordId: '01890a5d-ac96-774b-bcce-b302099a8059' };
    const otherSpace = { ...ctx, spaceId: '01890a5d-ac96-774b-bcce-b302099a805a' };
    expect(code(() => unwrapFileKey(recordKey, wrapped, otherRecord))).toBe('bad_ciphertext');
    expect(code(() => unwrapFileKey(recordKey, wrapped, otherSpace))).toBe('bad_ciphertext');
    expect(code(() => unwrapFileKey(recordKey, wrapped, { ...ctx, epoch: 4 }))).toBe(
      'bad_ciphertext',
    );
  });

  it('fails under another key or a tampered wrap', () => {
    const wrapped = wrapFileKey(recordKey, fileKey, ctx);
    expect(code(() => unwrapFileKey(randomBytes(32), wrapped, ctx))).toBe('bad_ciphertext');
    const tampered = wrapped.ciphertext.slice();
    tampered[47] = (tampered[47] ?? 0) ^ 1;
    expect(code(() => unwrapFileKey(recordKey, { ...wrapped, ciphertext: tampered }, ctx))).toBe(
      'bad_ciphertext',
    );
  });

  it('rejects malformed keys, wraps and contexts', () => {
    const wrapped = wrapFileKey(recordKey, fileKey, ctx);
    expect(code(() => wrapFileKey(randomBytes(16), fileKey, ctx))).toBe('malformed');
    expect(code(() => wrapFileKey(recordKey, randomBytes(31), ctx))).toBe('malformed');
    expect(code(() => wrapFileKey(recordKey, fileKey, { ...ctx, epoch: -1 }))).toBe('malformed');
    expect(code(() => wrapFileKey(recordKey, fileKey, { ...ctx, format: 2 }))).toBe(
      'unsupported_format',
    );
    expect(code(() => unwrapFileKey(randomBytes(31), wrapped, ctx))).toBe('malformed');
    expect(code(() => unwrapFileKey(recordKey, { ...wrapped, nonce: randomBytes(23) }, ctx))).toBe(
      'malformed',
    );
    expect(
      code(() => unwrapFileKey(recordKey, { ...wrapped, ciphertext: randomBytes(49) }, ctx)),
    ).toBe('malformed');
    expect(code(() => unwrapFileKey(recordKey, wrapped, { ...ctx, spaceId: 'x' }))).toBe(
      'malformed',
    );
  });
});
