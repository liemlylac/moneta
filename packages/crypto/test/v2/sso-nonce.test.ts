import { describe, expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { lp, text } from '../../src/v2/encoding.js';
import { checkSsoNonce, ssoNonce, SsoNonceError, ssoNonceString } from '../../src/v2/sso-nonce.js';

const jkt = randomBytes(32);
const random = randomBytes(32);

describe('SSO nonce', () => {
  it('is SHA-256(lp(server_name, jkt, random_32))', () => {
    expect(ssoNonce('example.com', jkt, random)).toEqual(
      sha256(lp(text('example.com'), jkt, random)),
    );
  });

  it('checks for the same server, key and random', () => {
    const nonce = ssoNonceString('example.com', jkt, random);
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(checkSsoNonce(nonce, 'example.com', jkt, random)).toBe(true);
  });

  it('fails for another server_name, jkt or random', () => {
    const nonce = ssoNonceString('example.com', jkt, random);
    expect(checkSsoNonce(nonce, 'evil.example', jkt, random)).toBe(false);
    expect(checkSsoNonce(nonce, 'example.com', randomBytes(32), random)).toBe(false);
    expect(checkSsoNonce(nonce, 'example.com', jkt, randomBytes(32))).toBe(false);
    expect(checkSsoNonce(nonce, 'example.com', jkt.subarray(1), random)).toBe(false);
  });

  it('rejects wrong input sizes', () => {
    expect(() => ssoNonce('example.com', randomBytes(31), random)).toThrow(SsoNonceError);
    expect(() => ssoNonce('example.com', jkt, randomBytes(16))).toThrow(SsoNonceError);
  });
});
