import { expect, it } from 'vitest';
import { SignedDeviceHistory, toBase64url } from '../src/index.js';

it('requires one signature over two closed objects for the same device', () => {
  const deviceId = '01938c2a-0000-7000-8000-0000000000d1';
  const id = { userId: 'u_abc', serverName: 'a.example', deviceId };
  const dskPub = toBase64url(new Uint8Array(65).fill(4));
  const cert = { ...id, dskPub, securityLevel: 'tee', createdAt: 1 };
  const revocation = { ...id, reason: 'retired', revokedAt: 2, cutoffs: [] };
  const object = { cert, revocation };
  const signature = toBase64url(new Uint8Array(64));
  const proof = { object, signature };
  expect(SignedDeviceHistory.parse(proof)).toEqual(proof);
  const mismatch = (change: object) => ({ ...object, revocation: { ...revocation, ...change } });
  const accepts = (v: unknown) => SignedDeviceHistory.safeParse(v).success;
  function check(object: unknown) {
    expect(accepts({ object, signature })).toBe(false);
  }
  check(mismatch({ userId: 'u_abd' }));
  check(mismatch({ serverName: 'b.example' }));
  check(mismatch({ deviceId: id.deviceId.replace(/1$/, '2') }));
  check(mismatch({ signature }));
  check({ ...object, extra: true });
  check({ ...object, cert: { ...cert, signature } });
  expect(accepts({ ...proof, extra: true })).toBe(false);
  expect(accepts({ object, signature: signature.slice(1) })).toBe(false);
});
