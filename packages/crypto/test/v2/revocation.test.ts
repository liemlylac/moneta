import { describe, expect, it } from 'vitest';
import { p256 } from '@noble/curves/nist.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { text, u32be, uint } from '../../src/v2/encoding.js';
import { generateSpaceKey } from '../../src/v2/index.js';
import {
  deviceCertCodec as certCodec,
  generateUserKeys,
  signObject,
  verifyObject,
  type DeviceCert,
} from '../../src/v2/identity.js';
import { openBundle, sealBundle } from '../../src/v2/keyring.js';
import {
  buildRevocationIndex,
  deviceRevocationCodec as revCodec,
  evaluateUmkRotations,
  isRevoked,
  RevocationError,
  rotateCompromised,
  umkRotationCodec,
  withinRevocationCutoff,
  type DeviceRevocation,
  type SignedRevocation,
  type UmkRotation,
} from '../../src/v2/revocation.js';

const user = { userId: 'u_abc234', serverName: 'example.com' };
const other = { userId: 'u_bob777', serverName: 'other.org:8448' };
const keys = generateUserKeys();
const [SPACE, SPACE_2, LOST, PHONE] = ['8001', '8002', '8057', '8058'].map(
  (s) => `01890a5d-ac96-774b-bcce-b3020999${s}`,
) as [string, string, string, string];

const certFor = (deviceId: string, owner = user): DeviceCert => ({
  ...owner,
  deviceId,
  dskPub: p256.getPublicKey(p256.utils.randomSecretKey(), false),
  securityLevel: 'secure-enclave',
  createdAt: 1_765_800_000_000,
});
const rev = (o: Partial<DeviceRevocation> = {}): DeviceRevocation => ({
  ...user,
  deviceId: LOST,
  reason: 'retired',
  revokedAt: 1_765_900_000_000,
  cutoffs: [{ spaceId: SPACE, devSeq: 5 }],
  ...o,
});
const signed = (r: DeviceRevocation, secret = keys.umk.secretKey): SignedRevocation => ({
  revocation: r,
  signature: signObject(revCodec, r, secret),
});
const indexOf = (...entries: SignedRevocation[]) =>
  buildRevocationIndex(user, [keys.umk.publicKey], entries).index;
const link = (devSeq: number, authorDeviceId = LOST) => ({ authorDeviceId, devSeq });
// crypto-spec § Composition: lp = u32be(len) ‖ field, repeated.
const byHand = (...fields: Uint8Array[]) =>
  concatBytes(...fields.flatMap((f) => [u32be(f.length), f]));

describe('deviceRevocationCodec', () => {
  it('signs every field under the device-revoke label', () => {
    const sig = signObject(revCodec, rev(), keys.umk.secretKey);
    expect(revCodec.label).toBe('moneta:device-revoke:v2');
    expect(verifyObject(revCodec, rev(), sig, keys.umk.publicKey).ok).toBe(true);
    for (const r of [
      rev({ cutoffs: [{ spaceId: SPACE, devSeq: 6 }] }),
      rev({ reason: 'compromised' }),
    ])
      expect(verifyObject(revCodec, r, sig, keys.umk.publicKey).ok).toBe(false);
  });

  it('encodes the fields in spec order, cutoffs as a counted list (known answer)', () => {
    const cutoffs = [
      { spaceId: SPACE, devSeq: 5 },
      { spaceId: SPACE_2, devSeq: 0 },
    ];
    const r = rev({ reason: 'compromised', cutoffs });
    const items = cutoffs.map((c) => byHand(text(c.spaceId), uint(c.devSeq)));
    const cutoffList = concatBytes(u32be(2), byHand(...items));
    const expected = byHand(
      text('u_abc234'),
      text('example.com'),
      text(LOST),
      text('compromised'),
      uint(1_765_900_000_000),
      cutoffList,
    );
    expect(revCodec.encode(r)).toEqual(expected);
    expect(expected.subarray(0, 12)).toEqual(Uint8Array.of(0, 0, 0, 8, ...text('u_abc234')));
  });

  it.each<[string, Partial<DeviceRevocation>]>([
    ['device id', { deviceId: 'nope' }],
    ['reason', { reason: 'lost' as DeviceRevocation['reason'] }],
    ['dev_seq', { cutoffs: [{ spaceId: SPACE, devSeq: 1.5 }] }],
    ['negative dev_seq', { cutoffs: [{ spaceId: SPACE, devSeq: -1 }] }],
    ['space id', { cutoffs: [{ spaceId: 'space', devSeq: 1 }] }],
    ['duplicate space', { cutoffs: [SPACE, SPACE].map((spaceId) => ({ spaceId, devSeq: 1 })) }],
    ['revoked_at', { revokedAt: 1.5 }],
    ['negative revoked_at', { revokedAt: -1 }],
    ['user id', { userId: 'Alice' }],
  ])('rejects a malformed %s', (_, o) => {
    expect(revCodec.valid(rev(o))).toBe(false);
    expect(() => signObject(revCodec, rev(o), keys.umk.secretKey)).toThrow();
  });
});

describe('umkRotationCodec', () => {
  const [oldUmkPub, newUmkPub, newUekPub] = [1, 2, 3].map((n) => new Uint8Array(32).fill(n)) as [
    Uint8Array,
    Uint8Array,
    Uint8Array,
  ];
  const rot = (o: Partial<UmkRotation> = {}): UmkRotation => ({
    ...user,
    oldUmkPub,
    newUmkPub,
    newUekPub,
    ...o,
  });

  it('encodes old, new UMK and new UEK in spec order (known answer)', () => {
    const expected = byHand(text('u_abc234'), text('example.com'), oldUmkPub, newUmkPub, newUekPub);
    expect(umkRotationCodec.label).toBe('moneta:umk-rotate:v2');
    expect(umkRotationCodec.encode(rot())).toEqual(expected);
  });

  it.each<[string, Partial<UmkRotation>]>([
    ['old UMK length', { oldUmkPub: new Uint8Array(31) }],
    ['new UMK length', { newUmkPub: new Uint8Array(33) }],
    ['new UEK length', { newUekPub: new Uint8Array(31) }],
    ['old UMK equal to the new one', { newUmkPub: oldUmkPub.slice() }],
    ['server name', { serverName: 'Example.com' }],
  ])('rejects a malformed %s', (_, o) => {
    expect(umkRotationCodec.valid(rot(o))).toBe(false);
  });
});

describe('buildRevocationIndex / isRevoked / withinRevocationCutoff', () => {
  it('rejects records from a revoked device past its cutoff', () => {
    const index = indexOf(signed(rev()));
    expect(isRevoked(index, LOST)).toBe(true);
    expect(withinRevocationCutoff(index, user, SPACE, link(5))).toBe(true);
    expect(withinRevocationCutoff(index, user, SPACE, link(6))).toBe(false);
    expect(withinRevocationCutoff(index, user, SPACE_2, link(1))).toBe(false);
    expect(isRevoked(index, PHONE)).toBe(false);
    expect(withinRevocationCutoff(index, user, SPACE, link(999, PHONE))).toBe(true);
  });

  it('merges several revocations of one device to the strictest, in any order', () => {
    const loose = signed(
      rev({ cutoffs: [SPACE, SPACE_2].map((spaceId) => ({ spaceId, devSeq: 9 })) }),
    );
    const strict = signed(rev({ reason: 'compromised' }));
    for (const index of [indexOf(loose, strict), indexOf(strict, loose)]) {
      expect(index.devices.get(LOST)?.reason).toBe('compromised');
      expect(withinRevocationCutoff(index, user, SPACE, link(6))).toBe(false);
      expect(withinRevocationCutoff(index, user, SPACE_2, link(1))).toBe(false);
    }
  });

  it('rejects revocations with a bad signature or for another user', () => {
    const forged = signed(rev(), generateUserKeys().umk.secretKey);
    const foreign = signed(rev({ ...other }));
    const { index, rejected } = buildRevocationIndex(user, [keys.umk.publicKey], [forged, foreign]);
    expect(rejected).toEqual([forged, foreign]);
    expect(isRevoked(index, LOST)).toBe(false);
  });

  it('accepts any UMK the caller trusts for the user; refuses another user’s record', () => {
    const next = generateUserKeys();
    const umks = [keys.umk.publicKey, next.umk.publicKey];
    const { index } = buildRevocationIndex(user, umks, [signed(rev(), next.umk.secretKey)]);
    expect(isRevoked(index, LOST)).toBe(true);
    const wrongUser = new RevocationError('wrong_user');
    expect(() => withinRevocationCutoff(index, other, SPACE, link(1))).toThrow(wrongUser);
  });
});

const self = { ...user, umkPub: keys.umk.publicKey };

describe('rotateCompromised', () => {
  const out = rotateCompromised(self, keys, LOST, [certFor(PHONE)]);
  const newUmk = out.keys.umk.publicKey;
  const recipient = (uekPub: Uint8Array) => ({
    ...user,
    uekPub,
    uekBindingSig: out.uekBindingSig,
    umkPub: newUmk,
    trust: 'pinned' as const,
  });

  it('signs the rotation with both UMKs and re-signs remaining devices with UMK′', () => {
    const { rotation, oldSig, newSig } = out.signedRotation;
    expect(rotation).toMatchObject({ oldUmkPub: keys.umk.publicKey, newUmkPub: newUmk });
    expect(rotation.newUekPub).toEqual(out.keys.uek.publicKey);
    expect(verifyObject(umkRotationCodec, rotation, oldSig, keys.umk.publicKey).ok).toBe(true);
    expect(verifyObject(umkRotationCodec, rotation, newSig, newUmk).ok).toBe(true);
    const { cert, certSig } = out.deviceCerts[0] ?? expect.fail('no cert');
    expect(verifyObject(certCodec, cert, certSig, newUmk).ok).toBe(true);
    expect(verifyObject(certCodec, cert, certSig, keys.umk.publicKey).ok).toBe(false);
  });

  it('leaves the old UEK unable to open any new epoch key', () => {
    const bundle = { ek: generateSpaceKey() };
    const sealed = sealBundle(recipient(out.uekBinding.uekPub), SPACE, 7, bundle);
    expect(() => openBundle(keys.uek.secretKey, SPACE, 7, user, sealed)).toThrow();
    expect(openBundle(out.keys.uek.secretKey, SPACE, 7, user, sealed).ek).toEqual(bundle.ek);
    expect(() => sealBundle(recipient(keys.uek.publicKey), SPACE, 7, bundle)).toThrow();
  });

  it.each([
    ['the revoked device kept', self, LOST, [certFor(LOST)]],
    ['another user’s device', self, LOST, [certFor(PHONE, other)]],
    ['a device listed twice', self, LOST, [certFor(PHONE), certFor(PHONE)]],
    ['a bad device id', self, 'x', []],
    ['a bad user', { ...self, userId: 'bad' }, LOST, []],
  ])('rejects %s', (_, who, revoked, devices) => {
    expect(() => rotateCompromised(who, keys, revoked, devices)).toThrow(
      new RevocationError('malformed'),
    );
  });

  it('rejects old keys that are not the user’s UMK pair', () => {
    const stranger = generateUserKeys();
    const wrongKeys = new RevocationError('wrong_keys');
    expect(() => rotateCompromised(self, stranger, LOST, [])).toThrow(wrongKeys);
    const mixed = {
      ...keys,
      umk: { publicKey: keys.umk.publicKey, secretKey: stranger.umk.secretKey },
    };
    expect(() => rotateCompromised(self, mixed, LOST, [])).toThrow(wrongKeys);
  });
});

describe('evaluateUmkRotations', () => {
  const pin = { ...user, umkPub: keys.umk.publicKey };
  const legit = rotateCompromised(self, keys, LOST, []);
  const thief = rotateCompromised(self, keys, LOST, []);
  const legitNew = legit.keys.umk.publicKey;
  const repinned = { ...user, umkPub: legitNew };
  const reason = (r: string) => ({ status: 'blocked', warning: 'W1b', reason: r });

  it('reports unchanged with no rotation and the pinned UMK presented', () => {
    expect(evaluateUmkRotations(pin, keys.umk.publicKey, [])).toEqual({ status: 'unchanged' });
  });

  it('gives a W1 notice for exactly one rotation signed by the pinned UMK and UMK′', () => {
    const rotations = [legit.signedRotation, { ...legit.signedRotation }];
    expect(evaluateUmkRotations(pin, legitNew, rotations)).toEqual({
      status: 'keys_changed',
      warning: 'W1',
      newUmkPub: legitNew,
      newUekPub: legit.keys.uek.publicKey,
    });
  });

  it('blocks (W1b) on two conflicting rotations', () => {
    const rotations = [legit.signedRotation, thief.signedRotation];
    expect(evaluateUmkRotations(pin, legitNew, rotations)).toEqual(reason('conflicting_rotations'));
  });

  it('blocks a changed UMK with no rotation, or one not from the pinned UMK', () => {
    expect(evaluateUmkRotations(pin, legitNew, [])).toEqual(reason('no_valid_rotation'));
    const elsewhereKeys = generateUserKeys();
    const elsewherePin = { ...user, umkPub: elsewhereKeys.umk.publicKey };
    const elsewhere = rotateCompromised(elsewherePin, elsewhereKeys, LOST, []);
    const rotations = [elsewhere.signedRotation];
    expect(evaluateUmkRotations(pin, elsewhere.keys.umk.publicKey, rotations)).toEqual(
      reason('not_from_pinned'),
    );
  });

  it('blocks a rotation missing either signature, or for another user', () => {
    const { rotation, oldSig, newSig } = legit.signedRotation;
    for (const s of [
      { rotation, oldSig, newSig: oldSig },
      { rotation, oldSig: newSig, newSig },
    ])
      expect(evaluateUmkRotations(pin, legitNew, [s])).toEqual(reason('invalid_rotation'));
    expect(evaluateUmkRotations({ ...pin, ...other }, legitNew, [legit.signedRotation])).toEqual(
      reason('invalid_rotation'),
    );
  });

  it('blocks when the directory presents a UMK other than the rotation target', () => {
    expect(evaluateUmkRotations(pin, keys.umk.publicKey, [legit.signedRotation])).toEqual(
      reason('presented_mismatch'),
    );
  });

  it('ignores a rotation already applied, but blocks a thief rotation off the replaced UMK', () => {
    expect(evaluateUmkRotations(repinned, legitNew, [legit.signedRotation])).toEqual({
      status: 'unchanged',
    });
    const rotations = [legit.signedRotation, thief.signedRotation];
    expect(evaluateUmkRotations(repinned, legitNew, rotations)).toEqual(reason('not_from_pinned'));
  });
});
