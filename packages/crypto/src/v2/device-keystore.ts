import { p256 } from '@noble/curves/nist.js';

export type SecurityLevel = 'strongbox' | 'secure-enclave' | 'tee' | 'os-keychain' | 'software';

export interface PublicKeyJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
}

export interface DeviceKeyStore {
  generateSigningKey(): Promise<PublicKeyJwk>;
  sign(data: Uint8Array): Promise<Uint8Array>;
  publicKey(): Promise<PublicKeyJwk>;
  wrap(plain: Uint8Array): Promise<Uint8Array>;
  unwrap(wrapped: Uint8Array): Promise<Uint8Array>;
  securityLevel(): SecurityLevel;
}

export class KeyStoreError extends Error {
  override readonly name = 'KeyStoreError';
}

export const P256_PUBLIC_KEY_LENGTH = 65;
export const ES256_SIGNATURE_LENGTH = 64;

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new KeyStoreError('invalid base64url');
  const binary = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export function jwkFromPublicKey(publicKey: Uint8Array): PublicKeyJwk {
  if (publicKey.length !== P256_PUBLIC_KEY_LENGTH || publicKey[0] !== 0x04) {
    throw new KeyStoreError('expected an uncompressed P-256 public key');
  }
  return {
    kty: 'EC',
    crv: 'P-256',
    x: toBase64Url(publicKey.slice(1, 33)),
    y: toBase64Url(publicKey.slice(33)),
  };
}

export function publicKeyFromJwk(jwk: {
  kty: string;
  crv: string;
  x: string;
  y: string;
}): Uint8Array {
  const x = fromBase64Url(jwk.x);
  const y = fromBase64Url(jwk.y);
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || x.length !== 32 || y.length !== 32) {
    throw new KeyStoreError('expected a P-256 JWK');
  }
  const publicKey = new Uint8Array(P256_PUBLIC_KEY_LENGTH);
  publicKey[0] = 0x04;
  publicKey.set(x, 1);
  publicKey.set(y, 33);
  return publicKey;
}

// Hardware does not normalise s, so both low and high s are accepted (crypto-spec § Field types).
export function verifyEs256(
  publicKey: Uint8Array,
  data: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (signature.length !== ES256_SIGNATURE_LENGTH) return false;
  try {
    return p256.verify(signature, data, publicKey, { lowS: false });
  } catch {
    return false;
  }
}
