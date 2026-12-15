import { describe, expect, it } from 'vitest';
import { x25519 } from '@noble/curves/ed25519.js';
import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils.js';
import vector from './fixtures/rfc9180-a2-1.json' with { type: 'json' };
import {
  deriveKeyPair,
  HpkeError,
  keySchedule,
  openBase,
  openKey,
  sealBase,
  sealKey,
  spaceKeyInfo,
  type SpaceKeyInfo,
} from '../../src/v2/hpke.js';

const b = hexToBytes;

describe('RFC 9180 A.2.1 (base, X25519, HKDF-SHA256, ChaCha20-Poly1305)', () => {
  it('derives the ephemeral and recipient key pairs', () => {
    const e = deriveKeyPair(b(vector.ikmE));
    expect(bytesToHex(e.secretKey)).toBe(vector.skEm);
    expect(bytesToHex(e.publicKey)).toBe(vector.pkEm);
    const r = deriveKeyPair(b(vector.ikmR));
    expect(bytesToHex(r.secretKey)).toBe(vector.skRm);
    expect(bytesToHex(r.publicKey)).toBe(vector.pkRm);
  });

  it('runs the key schedule', () => {
    const { key, baseNonce } = keySchedule(b(vector.shared_secret), b(vector.info));
    expect(bytesToHex(key)).toBe(vector.key);
    expect(bytesToHex(baseNonce)).toBe(vector.base_nonce);
  });

  it('seals sequence 0 to the expected enc and ciphertext', () => {
    const sealed = sealBase(
      b(vector.pkRm),
      b(vector.info),
      b(vector.seq0.aad),
      b(vector.seq0.pt),
      b(vector.skEm),
    );
    expect(bytesToHex(sealed.enc)).toBe(vector.enc);
    expect(bytesToHex(sealed.ciphertext)).toBe(vector.seq0.ct);
  });

  it('opens the RFC ciphertext', () => {
    const pt = openBase(
      b(vector.skRm),
      b(vector.info),
      b(vector.seq0.aad),
      b(vector.enc),
      b(vector.seq0.ct),
    );
    expect(bytesToHex(pt)).toBe(vector.seq0.pt);
  });
});

describe('sealKey / openKey', () => {
  const uekSecret = randomBytes(32);
  const uekPub = x25519.getPublicKey(uekSecret);
  const bundle = randomBytes(65);
  const base: SpaceKeyInfo = {
    spaceId: '01890a5d-ac96-774b-bcce-b302099a8057',
    epoch: 3,
    userId: 'u_abc234',
    serverName: 'example.com',
  };

  it('round-trips a 65-byte bundle to 32 + 81 bytes', () => {
    const { enc, ciphertext } = sealKey(uekPub, spaceKeyInfo(base), bundle);
    expect(enc.length).toBe(32);
    expect(ciphertext.length).toBe(81);
    expect(openKey(uekSecret, spaceKeyInfo(base), enc, ciphertext)).toEqual(bundle);
  });

  it.each<[string, Partial<SpaceKeyInfo>]>([
    ['space', { spaceId: '01890a5d-ac96-774b-bcce-b302099a8058' }],
    ['epoch', { epoch: 4 }],
    ['recipient', { userId: 'u_abc235' }],
    ['server', { serverName: 'example.org' }],
  ])('fails when the %s in info differs', (_, change) => {
    const { enc, ciphertext } = sealKey(uekPub, spaceKeyInfo(base), bundle);
    expect(() => openKey(uekSecret, spaceKeyInfo({ ...base, ...change }), enc, ciphertext)).toThrow(
      HpkeError,
    );
  });

  it('fails for another recipient key and for tampered data', () => {
    const { enc, ciphertext } = sealKey(uekPub, spaceKeyInfo(base), bundle);
    expect(() => openKey(randomBytes(32), spaceKeyInfo(base), enc, ciphertext)).toThrow(HpkeError);
    const tampered = ciphertext.slice();
    tampered[0] = (tampered[0] ?? 0) ^ 1;
    expect(() => openKey(uekSecret, spaceKeyInfo(base), enc, tampered)).toThrow(HpkeError);
    expect(() => openKey(uekSecret, spaceKeyInfo(base), enc.subarray(0, 31), ciphertext)).toThrow(
      HpkeError,
    );
  });

  it('uses a fresh ephemeral key on every seal', () => {
    const a = sealKey(uekPub, spaceKeyInfo(base), bundle);
    const c = sealKey(uekPub, spaceKeyInfo(base), bundle);
    expect(a.enc).not.toEqual(c.enc);
  });

  it('rejects a low-order recipient key', () => {
    expect(() => sealKey(new Uint8Array(32), spaceKeyInfo(base), bundle)).toThrow(HpkeError);
  });
});
