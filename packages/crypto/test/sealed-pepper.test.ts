import { describe, expect, it } from 'vitest';
import * as e from '../src/escrow.js';
import { openSealedPepper } from '../src/index.js';

const OWNER = { userId: 'u_abc', serverName: 'example.com' };
const sessionKey = crypto.getRandomValues(new Uint8Array(64));
const pepper = e.generatePepper();
const sealed = e.sealPepper(sessionKey, pepper, OWNER);
const open = (blob = sealed, key = sessionKey, owner = OWNER) => openSealedPepper(key, blob, owner);
const fails = (step: () => unknown) => {
  expect(step).toThrow(e.EscrowError);
};
const flipped = (index: number) => sealed.map((value, i) => (i === index ? value ^ 1 : value));

describe('sealed_pepper', () => {
  it('is 0x02 || nonce || ciphertext of 73 bytes, with a fresh nonce, and opens', () => {
    expect(sealed).toHaveLength(73);
    expect(e.SEALED_PEPPER_LENGTH).toBe(73);
    expect(sealed[0]).toBe(e.SEALED_PEPPER_VERSION);
    expect(e.SEALED_PEPPER_VERSION).toBe(0x02);
    expect(open()).toEqual(pepper);
    expect(e.sealPepper(sessionKey, pepper, OWNER)).not.toEqual(sealed);
  });

  it('refuses another leading byte', () => {
    for (const version of [0x00, 0x01, 0x03])
      fails(() => open(Uint8Array.of(version, ...sealed.subarray(1))));
  });

  it('refuses another length, truncated or extended', () => {
    for (const blob of [sealed.subarray(0, 0), sealed.subarray(0, 25), sealed.subarray(0, 72)])
      fails(() => open(blob));
    fails(() => open(Uint8Array.of(...sealed, 0)));
  });

  it('refuses a bit flip in the version, nonce, ciphertext or tag', () => {
    for (const index of [0, 1, 24, 25, 56, 57, 72]) fails(() => open(flipped(index)));
  });

  it('refuses a wrong session key, user_id or server_name', () => {
    fails(() =>
      open(
        sealed,
        sessionKey.map((v) => v ^ 1),
      ),
    );
    fails(() => open(sealed, sessionKey, { ...OWNER, userId: 'u_abd' }));
    fails(() => open(sealed, sessionKey, { ...OWNER, serverName: 'other.com' }));
  });

  it('takes only a session key of the length OPAQUE returns, on both sides', () => {
    expect(e.OPAQUE_SESSION_KEY_LENGTH).toBe(64);
    for (const length of [0, 32, 63, 65]) {
      const key = new Uint8Array(length);
      fails(() => open(sealed, key));
      fails(() => e.sealPepper(key, pepper, OWNER));
    }
  });

  it('seals only a 32-byte pepper', () => {
    for (const length of [0, 31, 33])
      fails(() => e.sealPepper(sessionKey, new Uint8Array(length), OWNER));
  });
});
