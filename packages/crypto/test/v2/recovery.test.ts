import { describe, expect, it } from 'vitest';
import { EncodingError, lp } from '../../src/v2/encoding.js';
import { generateUserKeys } from '../../src/v2/identity.js';
import * as r from '../../src/v2/recovery.js';

const OWNER = { userId: 'u_abc', serverName: 'example.com' };
const ZERO_WORDS = `${'abandon '.repeat(11)}about`; // BIP39 vector: 16 zero bytes

describe('recovery key words', () => {
  it('generates 12 words and decodes them to 16 bytes, ignoring case and spacing', () => {
    const words = r.generateRecoveryKey();
    expect(words.split(' ')).toHaveLength(12);
    expect(r.recoveryEntropy(words)).toHaveLength(16);
    expect(r.generateRecoveryKey()).not.toBe(words);
    expect(r.recoveryEntropy(ZERO_WORDS)).toEqual(new Uint8Array(16));
    const messy = ` ${ZERO_WORDS.toUpperCase().replace(/ /g, ' \n ')} `;
    expect(r.recoveryEntropy(messy)).toEqual(new Uint8Array(16));
  });

  it('rejects a bad checksum, an unknown word, the wrong count and 24 words', () => {
    const eleven = 'abandon '.repeat(11);
    const bad = [`${eleven}abandon`, `${eleven}notaword`, eleven, `${eleven.repeat(2)}abandon art`];
    for (const words of bad) expect(() => r.recoveryEntropy(words)).toThrow(r.RecoveryError);
  });

  it('derives a 32-byte backup key from the 16 entropy bytes only', () => {
    const key = r.deriveBackupKey(new Uint8Array(16));
    expect(key).toHaveLength(32);
    expect(r.deriveBackupKey(new Uint8Array(16))).toEqual(key);
    expect(r.deriveBackupKey(new Uint8Array(16).fill(1))).not.toEqual(key);
    expect(() => r.deriveBackupKey(new Uint8Array(32))).toThrow(r.RecoveryError);
  });
});

describe('field and user-secret codecs', () => {
  it('decodes exactly the fields lp() wrote', () => {
    const a = Uint8Array.of(1, 2);
    expect(r.decodeFields(lp(a, new Uint8Array(0)), 2)).toEqual([a, new Uint8Array(0)]);
    for (const bytes of [lp(a), lp(a).subarray(0, 5), Uint8Array.of(...lp(a), 0)])
      expect(() => r.decodeFields(bytes, bytes.length === 6 ? 2 : 1)).toThrow(EncodingError);
  });

  it('round-trips user secrets and rederives the public keys', () => {
    const keys = generateUserKeys();
    expect(r.decodeUserSecrets(r.encodeUserSecrets(keys))).toEqual(keys);
    const short = lp(new Uint8Array(31), new Uint8Array(32));
    expect(() => r.decodeUserSecrets(short)).toThrow(EncodingError);
    const bad = { ...keys, uek: { ...keys.uek, secretKey: new Uint8Array(16) } };
    expect(() => r.encodeUserSecrets(bad)).toThrow(EncodingError);
  });
});

describe('backup blob', () => {
  const keys = generateUserKeys();
  const key = r.deriveBackupKey(r.recoveryEntropy(r.generateRecoveryKey()));
  const blob = r.sealBackup(key, keys, OWNER);

  it('is 0x02 || nonce || ciphertext and opens with the same recovery key', () => {
    expect(blob[0]).toBe(0x02);
    expect(blob).toHaveLength(1 + 24 + 72 + 16);
    expect(r.openBackup(key, blob, OWNER)).toEqual(keys);
    expect(r.sealBackup(key, keys, OWNER)).not.toEqual(blob);
  });

  it('fails with a wrong recovery key or for another user or server (AAD)', () => {
    const wrong = r.deriveBackupKey(r.recoveryEntropy(r.generateRecoveryKey()));
    expect(() => r.openBackup(wrong, blob, OWNER)).toThrow(r.RecoveryError);
    for (const owner of [
      { ...OWNER, userId: 'u_abd' },
      { ...OWNER, serverName: 'other.com' },
    ])
      expect(() => r.openBackup(key, blob, owner)).toThrow(r.RecoveryError);
  });

  it('fails when tampered, truncated or of an unknown version', () => {
    for (const i of [1, 30, blob.length - 1]) {
      const tampered = blob.slice();
      tampered[i] = (tampered[i] ?? 0) ^ 1;
      expect(() => r.openBackup(key, tampered, OWNER)).toThrow(r.RecoveryError);
    }
    expect(() => r.openBackup(key, blob.subarray(0, 20), OWNER)).toThrow(r.RecoveryError);
    const v1 = Uint8Array.of(0x01, ...blob.subarray(1));
    expect(() => r.openBackup(key, v1, OWNER)).toThrow('unknown backup blob version');
  });
});
