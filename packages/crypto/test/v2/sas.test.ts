import { describe, expect, it } from 'vitest';
import { x25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes } from '@noble/hashes/utils.js';
import { lp, text } from '../../src/v2/encoding.js';
import { hkdf } from '../../src/v2/kdf.js';
import { crossSignCodec, generateUserKeys, verifyObject } from '../../src/v2/identity.js';
import {
  checkSasCommitment,
  checkVerifyQr,
  crossSignVerified,
  decodeVerifyQr,
  deriveSas,
  encodeVerifyQr,
  generateSasKeyPair,
  newQrSecret,
  SAS_EMOJI,
  sasCommitment,
  sasDigits,
  sasEmoji,
  sasEmojiIndices,
  SasError,
  verifyQrSecretReturned,
  type SasInput,
  type VerifyQr,
} from '../../src/v2/sas.js';

const TX = '01890a5d-ac96-774b-bcce-b302099a8057';
const alice = generateUserKeys();
const bob = generateUserKeys();
const a = { userId: 'u_alice2', serverName: 'a.example', umkPub: alice.umk.publicKey };
const b = { userId: 'u_bob777', serverName: 'b.example:8448', umkPub: bob.umk.publicKey };
const ekA = generateSasKeyPair();
const ekB = generateSasKeyPair();
const commitment = sasCommitment(TX, ekA.publicKey);
const base = { transactionId: TX, epkA: ekA.publicKey, epkB: ekB.publicKey, a, b };
const forA: SasInput = { ...base, ownSecret: ekA.secretKey };
const forB: SasInput = { ...base, ownSecret: ekB.secretKey, commitment };

describe('SAS emoji table', () => {
  it('has the 64 spec entries in order, with U+FE0F where the spec has it', () => {
    expect(SAS_EMOJI).toHaveLength(64);
    expect(SAS_EMOJI[0]).toEqual({ emoji: '🐶', name: 'dog' });
    expect(SAS_EMOJI[16]).toEqual({ emoji: '🦉', name: 'owl' });
    expect(SAS_EMOJI[33]).toEqual({ emoji: '☀️', name: 'sun' });
    expect(SAS_EMOJI[35]?.emoji).toBe('❄️');
    expect(SAS_EMOJI[58]).toEqual({ emoji: '💡', name: 'light bulb' });
    expect(SAS_EMOJI[60]?.emoji).toBe('✂️');
    expect(SAS_EMOJI[63]).toEqual({ emoji: '🚀', name: 'rocket' });
    expect(new Set(SAS_EMOJI.map((e) => e.emoji)).size).toBe(64);
  });
});

describe('commitment', () => {
  it('is SHA-256(lp(label, transaction_id, epk_A))', () => {
    const expected = sha256(lp(text('moneta:sas-commit:v2'), text(TX), ekA.publicKey));
    expect(bytesToHex(commitment)).toBe(bytesToHex(expected));
    expect(checkSasCommitment(TX, ekA.publicKey, commitment)).toBe(true);
  });

  it('rejects another key, another transaction or a wrong length', () => {
    expect(checkSasCommitment(TX, ekB.publicKey, commitment)).toBe(false);
    expect(
      checkSasCommitment('01890a5d-ac96-774b-bcce-b302099a8058', ekA.publicKey, commitment),
    ).toBe(false);
    expect(checkSasCommitment(TX, ekA.publicKey, commitment.slice(1))).toBe(false);
    expect(() => sasCommitment('not-a-uuid', ekA.publicKey)).toThrow(SasError);
    expect(() => sasCommitment(TX, ekA.publicKey.slice(1))).toThrow(SasError);
  });
});

describe('deriveSas', () => {
  it('gives both sides the same 6 bytes, per the spec formula', () => {
    const sas = deriveSas(forA);
    expect(sas).toHaveLength(6);
    expect(bytesToHex(deriveSas(forB))).toBe(bytesToHex(sas));
    const context = [
      text(TX),
      ekA.publicKey,
      ekB.publicKey,
      text(a.userId),
      text(a.serverName),
      a.umkPub,
      text(b.userId),
      text(b.serverName),
      b.umkPub,
    ];
    const shared = x25519.getSharedSecret(ekA.secretKey, ekB.publicKey);
    const recomputed = hkdf(shared, 'moneta:sas:v2', { context, length: 6 });
    expect(bytesToHex(recomputed)).toBe(bytesToHex(sas));
  });

  it('changes with a substituted epk or a different UMK on either side', () => {
    const sas = bytesToHex(deriveSas(forA));
    const ekM = generateSasKeyPair();
    expect(bytesToHex(deriveSas({ ...forA, epkB: ekM.publicKey }))).not.toBe(sas);
    const other = generateUserKeys().umk.publicKey;
    expect(bytesToHex(deriveSas({ ...forA, a: { ...a, umkPub: other } }))).not.toBe(sas);
    expect(bytesToHex(deriveSas({ ...forA, b: { ...b, umkPub: other } }))).not.toBe(sas);
    expect(bytesToHex(deriveSas({ ...forA, b: { ...b, userId: 'u_bob776' } }))).not.toBe(sas);
  });

  it('on B, rejects a missing or mismatching commitment', () => {
    expect(() => deriveSas({ ...base, ownSecret: ekB.secretKey })).toThrow('commitment mismatch');
    const swapped = { ...forB, epkA: generateSasKeyPair().publicKey };
    expect(() => deriveSas(swapped)).toThrow('commitment mismatch');
  });

  it('rejects malformed input and reflected or foreign keys', () => {
    expect(() => deriveSas({ ...forA, transactionId: TX.toUpperCase() })).toThrow(SasError);
    expect(() => deriveSas({ ...forA, epkB: ekB.publicKey.slice(1) })).toThrow(SasError);
    expect(() => deriveSas({ ...forA, ownSecret: new Uint8Array(31) })).toThrow(SasError);
    expect(() => deriveSas({ ...forA, a: { ...a, umkPub: new Uint8Array(31) } })).toThrow(SasError);
    expect(() => deriveSas({ ...forA, b: { ...b, serverName: 'B.example' } })).toThrow(SasError);
    expect(() => deriveSas({ ...forA, epkB: ekA.publicKey })).toThrow('epk_A equals epk_B');
    expect(() => deriveSas({ ...forA, ownSecret: generateSasKeyPair().secretKey })).toThrow(
      'neither',
    );
    expect(() => deriveSas({ ...forA, epkB: new Uint8Array(32) })).toThrow('invalid ephemeral key');
  });
});

describe('encodings', () => {
  // 0b000001 000010 000011 000100 000101 000110 111111 | trailing 6 bits 101010
  const sas = Uint8Array.of(0x04, 0x20, 0xc4, 0x14, 0x6f, 0xea);

  it('takes emoji indices from bits 0–41 in groups of 6', () => {
    expect(sasEmojiIndices(sas)).toEqual([1, 2, 3, 4, 5, 6, 63]);
    expect(sasEmoji(sas).map((e) => e.name)).toEqual([
      'cat',
      'mouse',
      'rabbit',
      'fox',
      'bear',
      'panda',
      'rocket',
    ]);
  });

  it('takes digits from bits 0–38 in groups of 13, plus 1000', () => {
    expect(sasDigits(new Uint8Array(6))).toEqual([1000, 1000, 1000]);
    expect(sasDigits(new Uint8Array(6).fill(0xff))).toEqual([9191, 9191, 9191]);
    // 0000000000001 0000000000010 0000000000011 | 000000000
    expect(sasDigits(Uint8Array.of(0x00, 0x08, 0x00, 0x80, 0x06, 0x00))).toEqual([
      1001, 1002, 1003,
    ]);
  });

  it('rejects a SAS that is not 6 bytes', () => {
    expect(() => sasEmoji(new Uint8Array(5))).toThrow(SasError);
    expect(() => sasDigits(new Uint8Array(7))).toThrow(SasError);
  });
});

describe('crossSignVerified', () => {
  it('signs a cross_sign of the other UMK that verifies under the signer UMK', () => {
    const { crossSign, signature } = crossSignVerified(b, alice.umk.secretKey);
    expect(crossSign).toEqual({ userId: b.userId, serverName: b.serverName, umkPub: b.umkPub });
    expect(verifyObject(crossSignCodec, crossSign, signature, alice.umk.publicKey)).toEqual({
      ok: true,
    });
    expect(() => crossSignVerified({ ...b, userId: 'Bob' }, alice.umk.secretKey)).toThrow();
  });
});

describe('verify QR', () => {
  const qr: VerifyQr = { ...a, transactionId: TX, otherUmkPub: b.umkPub, secret: newQrSecret() };
  const oneWayQr: VerifyQr = { ...a, transactionId: TX, secret: qr.secret };

  it('round-trips with and without other_umk_pub', () => {
    const uri = encodeVerifyQr(qr);
    expect(uri.startsWith('moneta://verify/')).toBe(true);
    expect(uri).not.toContain('=');
    expect(decodeVerifyQr(uri)).toEqual(qr);
    expect(decodeVerifyQr(encodeVerifyQr(oneWayQr))).toEqual(oneWayQr);
  });

  it('encodes 0x02 ‖ 0x02 ‖ enc(object)', () => {
    const b64 = encodeVerifyQr(qr).slice('moneta://verify/'.length);
    const raw = Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
      c.charCodeAt(0),
    );
    const object = lp(
      text(TX),
      text(a.userId),
      text(a.serverName),
      a.umkPub,
      concatBytes(Uint8Array.of(1), b.umkPub),
      qr.secret,
    );
    expect(bytesToHex(raw)).toBe(bytesToHex(concatBytes(Uint8Array.of(2, 2), object)));
  });

  it('rejects malformed payloads', () => {
    expect(() => encodeVerifyQr({ ...qr, secret: new Uint8Array(15) })).toThrow(SasError);
    expect(() => encodeVerifyQr({ ...qr, otherUmkPub: new Uint8Array(31) })).toThrow(SasError);
    expect(() => decodeVerifyQr('moneta://link/AgI')).toThrow('not a verify qr');
    expect(() => decodeVerifyQr('moneta://verify/!!')).toThrow('invalid base64url');
    expect(() => decodeVerifyQr('moneta://verify/AgE')).toThrow('unknown qr type');
    const uri = encodeVerifyQr(qr);
    expect(() => decodeVerifyQr(uri.slice(0, -8))).toThrow(SasError);
  });

  it('scanner checks umk_pub and other_umk_pub; displayer checks the returned secret', () => {
    expect(checkVerifyQr(qr, a.umkPub, b.umkPub)).toEqual({ ok: true, mutual: true });
    expect(checkVerifyQr(oneWayQr, a.umkPub, b.umkPub)).toEqual({
      ok: true,
      mutual: false,
    });
    expect(checkVerifyQr(qr, b.umkPub, b.umkPub)).toEqual({ ok: false, reason: 'umk_mismatch' });
    expect(checkVerifyQr(qr, a.umkPub, a.umkPub)).toEqual({ ok: false, reason: 'not_my_umk' });
    expect(verifyQrSecretReturned(qr, qr.secret)).toBe(true);
    expect(verifyQrSecretReturned(qr, newQrSecret())).toBe(false);
    expect(verifyQrSecretReturned(oneWayQr, qr.secret)).toBe(false);
  });
});
