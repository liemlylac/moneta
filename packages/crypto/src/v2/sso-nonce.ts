import { sha256 } from '@noble/hashes/sha2.js';
import { lp, text } from './encoding.js';
import { base64url } from './dpop.js';

export class SsoNonceError extends Error {
  override readonly name = 'SsoNonceError';
}

function check(jkt: Uint8Array, random32: Uint8Array): void {
  if (jkt.length !== 32) throw new SsoNonceError('jkt must be a 32-byte thumbprint');
  if (random32.length !== 32) throw new SsoNonceError('random must be 32 bytes');
}

export function ssoNonce(serverName: string, jkt: Uint8Array, random32: Uint8Array): Uint8Array {
  check(jkt, random32);
  return sha256(lp(text(serverName), jkt, random32));
}

// The ID token carries the nonce as text; base64url of the 32 bytes is the form both sides compare.
export function ssoNonceString(serverName: string, jkt: Uint8Array, random32: Uint8Array): string {
  return base64url(ssoNonce(serverName, jkt, random32));
}

export function checkSsoNonce(
  tokenNonce: string,
  ownServerName: string,
  requestJkt: Uint8Array,
  random32: Uint8Array,
): boolean {
  if (requestJkt.length !== 32 || random32.length !== 32) return false;
  return tokenNonce === ssoNonceString(ownServerName, requestJkt, random32);
}
