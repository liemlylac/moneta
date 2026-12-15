import { describe, expect, it } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { lp, text } from '../../src/v2/encoding.js';
import {
  checkPin,
  crossSignCodec,
  deviceCertCodec,
  generateUserKeys,
  handleClaimCodec,
  IdentityError,
  signObject,
  uekBindingCodec,
  umkFingerprint,
  verifyObject,
  type CrossSign,
  type DeviceCert,
  type HandleClaim,
  type UekBinding,
} from '../../src/v2/identity.js';

const alice = generateUserKeys();
const mallory = generateUserKeys();
const user = { userId: 'u_abc234', serverName: 'example.com' };

const cert: DeviceCert = {
  ...user,
  deviceId: '01890a5d-ac96-774b-bcce-b302099a8057',
  dskPub: p256.getPublicKey(p256.utils.randomSecretKey(), false),
  securityLevel: 'secure-enclave',
  createdAt: 1_765_800_000_000,
};
const binding: UekBinding = { ...user, uekPub: alice.uek.publicKey };
const cross: CrossSign = {
  userId: 'u_bob777',
  serverName: 'other.org:8448',
  umkPub: mallory.umk.publicKey,
};
const claim: HandleClaim = { ...user, username: 'alice', issuedAt: 1_765_800_000_000 };

describe('user keys', () => {
  it('generates 32-byte Ed25519 and X25519 key pairs', () => {
    expect(alice.umk.publicKey.length).toBe(32);
    expect(alice.uek.publicKey.length).toBe(32);
    expect(ed25519.getPublicKey(alice.umk.secretKey)).toEqual(alice.umk.publicKey);
    expect(alice.umk.secretKey).not.toEqual(generateUserKeys().umk.secretKey);
  });
});

describe('signed objects', () => {
  it('signs lp(label, enc(object)) with the UMK', () => {
    const sig = signObject(deviceCertCodec, cert, alice.umk.secretKey);
    const message = lp(text('moneta:device-cert:v2'), deviceCertCodec.encode(cert));
    expect(ed25519.verify(sig, message, alice.umk.publicKey)).toBe(true);
  });

  it('verifies each object type with its signer', () => {
    const cases = [
      [deviceCertCodec, cert],
      [uekBindingCodec, binding],
      [crossSignCodec, cross],
      [handleClaimCodec, claim],
    ] as const;
    for (const [codec, value] of cases) {
      const sig = signObject(codec, value, alice.umk.secretKey);
      expect(verifyObject(codec, value, sig, alice.umk.publicKey)).toEqual({ ok: true });
    }
  });

  it('rejects a cert signed by another UMK', () => {
    const sig = signObject(deviceCertCodec, cert, mallory.umk.secretKey);
    expect(verifyObject(deviceCertCodec, cert, sig, alice.umk.publicKey)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
  });

  it.each<[string, Partial<DeviceCert>]>([
    ['userId', { userId: 'u_abc235' }],
    ['serverName', { serverName: 'example.org' }],
    ['deviceId', { deviceId: '01890a5d-ac96-774b-bcce-b302099a8058' }],
    ['dskPub', { dskPub: p256.getPublicKey(p256.utils.randomSecretKey(), false) }],
    ['securityLevel', { securityLevel: 'software' }],
    ['createdAt', { createdAt: 1_765_800_000_001 }],
  ])('rejects a cert whose %s changed', (_, change) => {
    const sig = signObject(deviceCertCodec, cert, alice.umk.secretKey);
    expect(verifyObject(deviceCertCodec, { ...cert, ...change }, sig, alice.umk.publicKey).ok).toBe(
      false,
    );
  });

  it('rejects a changed cross-signature or handle claim', () => {
    const crossSig = signObject(crossSignCodec, cross, alice.umk.secretKey);
    const other = { ...cross, umkPub: alice.umk.publicKey };
    expect(verifyObject(crossSignCodec, other, crossSig, alice.umk.publicKey).ok).toBe(false);
    const claimSig = signObject(handleClaimCodec, claim, alice.umk.secretKey);
    for (const change of [{ username: 'alicia' }, { issuedAt: 1 }, { userId: 'u_abc235' }]) {
      expect(
        verifyObject(handleClaimCodec, { ...claim, ...change }, claimSig, alice.umk.publicKey).ok,
      ).toBe(false);
    }
  });

  it('never accepts a signature for one purpose as another', () => {
    const asBinding = signObject(uekBindingCodec, binding, alice.umk.secretKey);
    const sameFields: CrossSign = { ...user, umkPub: alice.uek.publicKey };
    expect(verifyObject(crossSignCodec, sameFields, asBinding, alice.umk.publicKey).ok).toBe(false);
  });

  it('refuses to sign and reports malformed objects', () => {
    const bad = [
      { ...cert, deviceId: '01890A5D-AC96-774B-BCCE-B302099A8057' },
      { ...cert, serverName: 'Example.com' },
      { ...cert, serverName: 'example.com:443' },
      { ...cert, dskPub: cert.dskPub.subarray(1) },
      { ...cert, createdAt: -1 },
    ];
    for (const value of bad) {
      expect(() => signObject(deviceCertCodec, value, alice.umk.secretKey)).toThrow(IdentityError);
      expect(verifyObject(deviceCertCodec, value, new Uint8Array(64), alice.umk.publicKey)).toEqual(
        {
          ok: false,
          reason: 'malformed',
        },
      );
    }
    expect(() =>
      signObject(handleClaimCodec, { ...claim, username: 'Alice' }, alice.umk.secretKey),
    ).toThrow(IdentityError);
  });
});

describe('fingerprint and pinning', () => {
  it('fingerprints bind the user and the key', () => {
    const fp = bytesToHex(umkFingerprint(user, alice.umk.publicKey));
    expect(fp).toHaveLength(64);
    expect(
      bytesToHex(umkFingerprint({ ...user, serverName: 'example.org' }, alice.umk.publicKey)),
    ).not.toBe(fp);
    expect(bytesToHex(umkFingerprint(user, mallory.umk.publicKey))).not.toBe(fp);
  });

  it('pins on first use, matches the same key and flags a change', () => {
    const pin = { ...user, umkPub: alice.umk.publicKey };
    expect(checkPin(undefined, pin)).toBe('first_use');
    expect(checkPin(pin, { ...pin, umkPub: alice.umk.publicKey.slice() })).toBe('match');
    expect(checkPin(pin, { ...pin, umkPub: mallory.umk.publicKey })).toBe('changed');
    expect(() => checkPin(pin, { ...pin, userId: 'u_other' })).toThrow(IdentityError);
  });
});
