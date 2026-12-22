import { expect, it } from 'vitest';
import type { z } from 'zod';
import * as s from '../src/index.js';

function bytes(length: number, first = 0) {
  const value = new Uint8Array(length);
  value[0] = first;
  return s.toBase64url(value);
}

const user = { userId: 'u_abc', serverName: 'home.example:8448' };
const deviceId = s.uuidv7();
const cert = { ...user, deviceId, dskPub: bytes(65, 4), securityLevel: 'tee', createdAt: 0 };
const binding = { ...user, uekPub: bytes(32) };
const cross = { ...user, umkPub: bytes(32) };
const claim = { ...user, username: 'alice', issuedAt: Number.MAX_SAFE_INTEGER };
const cutoff = { spaceId: s.uuidv7(), devSeq: 0 };
const revoke = { ...user, deviceId, reason: 'retired', revokedAt: 0, cutoffs: [cutoff] };
const rotation = {
  ...user,
  oldUmkPub: bytes(32),
  newUmkPub: bytes(32, 1),
  newUekPub: bytes(32, 2),
};
const signature = bytes(64);
const signatures = { old: signature, new: bytes(64, 1) };
const signedRotation = { object: rotation, signatures };
const escrow = { v: 2, saltE: bytes(16), escrowBlob: bytes(57, 2) };

function check(schema: z.ZodTypeAny, valid: object, ...invalid: object[]) {
  expect(schema.parse(valid)).toEqual(valid);
  for (const patch of [{ extra: true }, ...invalid])
    expect(schema.safeParse({ ...valid, ...patch }).success).toBe(false);
}

it('requires canonical identifiers, keys, security levels and safe times', () => {
  check(
    s.DeviceCert,
    cert,
    { dskPub: bytes(64, 4) },
    { dskPub: bytes(65, 3) },
    { securityLevel: 'unknown' },
    { createdAt: -1 },
    { deviceId: 'bad' },
    { userId: 'alice' },
    { serverName: 'home.example:443' },
    { serverName: 'A.example' },
    { serverName: 'home.example:65536' },
    { serverName: 'a..example' },
  );
  check(s.UekBinding, binding, { uekPub: bytes(31) }, { uekPub: binding.uekPub + '=' });
  check(s.CrossSign, cross, { umkPub: bytes(33) });
  check(
    s.HandleClaim,
    claim,
    { username: 'Alice' },
    { username: 'ａlice' },
    { username: 'admin' },
    { issuedAt: 2 ** 53 },
  );
});

it('allows zero cutoffs and requires distinct spaces and a new UMK', () => {
  check(
    s.DeviceRevocation,
    revoke,
    { reason: 'lost' },
    { revokedAt: 0.5 },
    { cutoffs: [cutoff, { ...cutoff, devSeq: 1 }] },
    { cutoffs: [{ ...cutoff, devSeq: -1 }] },
    { cutoffs: [{ ...cutoff, extra: true }] },
    { cutoffs: [{ ...cutoff, spaceId: 'bad' }] },
  );
  check(
    s.UmkRotation,
    rotation,
    { oldUmkPub: bytes(31) },
    { newUmkPub: bytes(31) },
    { newUekPub: bytes(31) },
    { newUmkPub: rotation.oldUmkPub },
  );
});

it('checks nested objects and all signatures', () => {
  for (const [schema, object] of [
    [s.SignedDeviceCert, cert],
    [s.SignedUekBinding, binding],
    [s.SignedCrossSign, cross],
    [s.SignedHandleClaim, claim],
    [s.SignedDeviceRevocation, revoke],
  ] as const) {
    check(
      schema,
      { object, signature },
      { signature: bytes(63) },
      { object: { ...object, extra: true } },
      { object: {} },
    );
  }
  check(
    s.SignedUmkRotation,
    signedRotation,
    { signatures: { ...signatures, old: bytes(63) } },
    { signatures: { ...signatures, new: bytes(63) } },
    { signatures: { ...signatures, extra: true } },
    { signatures: { old: signature } },
  );
});

it('binds each personal kind to its signed wrapper', () => {
  check(
    s.CrossSignPayload,
    { kind: 'cross_sign', object: cross, signature },
    { kind: 'device_revocation' },
    { object: revoke },
  );
  check(
    s.DeviceRevocationPayload,
    { kind: 'device_revocation', object: revoke, signature },
    { kind: 'cross_sign' },
    { signature: bytes(63) },
  );
  check(
    s.UmkRotationPayload,
    { kind: 'umk_rotation', ...signedRotation },
    { kind: 'cross_sign' },
    { signatures: {} },
  );
});

it('distinguishes corrupt v2 blobs from unknown versions even when sizes change', () => {
  expect(s.BackupBlob.parse(bytes(113, 2))).toBe(bytes(113, 2));
  for (const bad of [bytes(112, 2), '', '!', bytes(113, 2) + '='])
    expect(() => s.BackupBlob.parse(bad)).toThrow(/113 bytes/);
  check(s.EscrowCloudValue, escrow, { saltE: bytes(15) }, { escrowBlob: bytes(56, 2) }, { v: '2' });
  for (const size of [113, 120])
    expect(() => s.BackupBlob.parse(bytes(size, 3))).toThrow(/unsupported version/);
  for (const patch of [{ v: 3 }, { escrowBlob: bytes(57, 3) }, { escrowBlob: bytes(58, 3) }])
    expect(() => s.EscrowCloudValue.parse({ ...escrow, ...patch })).toThrow(/unsupported version/);
});
