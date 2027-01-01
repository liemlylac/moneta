import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { text } from './encoding.js';
import {
  publicKeyFromJwk,
  verifyEs256,
  type DeviceKeyStore,
  type PublicKeyJwk,
} from './device-keystore.js';

export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function fromBase64url(s: string): Uint8Array | undefined {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return undefined;
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

// RFC 7638: required members only, lexicographic order, no whitespace.
export function jwkThumbprint(jwk: PublicKeyJwk): Uint8Array {
  return sha256(text(`{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}","y":"${jwk.y}"}`));
}

// RFC 9449 § 4.2: htu is the request URI without query and fragment.
export function normaliseHtu(uri: string): string {
  const url = new URL(uri);
  return `${url.protocol}//${url.host}${url.pathname}`;
}

export interface DpopClaims {
  htm: string;
  htu: string;
  nonce?: string;
  accessToken?: string;
}

const encodeJson = (value: unknown) => base64url(text(JSON.stringify(value)));

export async function createDpopProof(
  store: DeviceKeyStore,
  { htm, htu, nonce, accessToken }: DpopClaims,
  now: Date = new Date(),
): Promise<string> {
  const header = { typ: 'dpop+jwt', alg: 'ES256', jwk: await store.publicKey() };
  const payload = {
    jti: base64url(randomBytes(16)),
    htm,
    htu: normaliseHtu(htu),
    iat: Math.floor(now.getTime() / 1000),
    ...(nonce === undefined ? {} : { nonce }),
    ...(accessToken === undefined ? {} : { ath: base64url(sha256(text(accessToken))) }),
  };
  const signingInput = `${encodeJson(header)}.${encodeJson(payload)}`;
  return `${signingInput}.${base64url(await store.sign(text(signingInput)))}`;
}

export interface DpopExpectations extends DpopClaims {
  now?: Date;
  maxAgeSeconds?: number;
  maxFutureSkewSeconds?: number;
  jkt?: Uint8Array;
}

export type DpopFailure =
  | 'malformed'
  | 'bad_header'
  | 'bad_signature'
  | 'htm_mismatch'
  | 'htu_mismatch'
  | 'stale'
  | 'nonce_mismatch'
  | 'ath_mismatch'
  | 'key_mismatch';

export type DpopResult =
  { ok: true; jkt: Uint8Array; jti: string; iat: number } | { ok: false; reason: DpopFailure };

const DEFAULT_FUTURE_SKEW_SECONDS = 60;

function parseJson(part: string): Record<string, unknown> | undefined {
  const bytes = fromBase64url(part);
  if (bytes === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function asJwk(value: unknown): PublicKeyJwk | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { kty, crv, x, y, d } = value as Record<string, unknown>;
  if (
    kty !== 'EC' ||
    crv !== 'P-256' ||
    typeof x !== 'string' ||
    typeof y !== 'string' ||
    d !== undefined
  ) {
    return undefined;
  }
  return { kty, crv, x, y };
}

const equal = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export function verifyDpopProof(proof: string, expected: DpopExpectations): DpopResult {
  const fail = (reason: DpopFailure): DpopResult => ({ ok: false, reason });
  const parts = proof.split('.');
  if (parts.length !== 3) return fail('malformed');
  const [h = '', p = '', s = ''] = parts;
  const header = parseJson(h);
  const payload = parseJson(p);
  const signature = fromBase64url(s);
  if (header === undefined || payload === undefined || signature === undefined)
    return fail('malformed');

  const jwk = asJwk(header.jwk);
  if (header.typ !== 'dpop+jwt' || header.alg !== 'ES256' || jwk === undefined)
    return fail('bad_header');
  let publicKey: Uint8Array;
  try {
    publicKey = publicKeyFromJwk(jwk);
  } catch {
    return fail('bad_header');
  }
  if (!verifyEs256(publicKey, text(`${h}.${p}`), signature)) return fail('bad_signature');

  const { jti, htm, htu, iat, nonce, ath } = payload;
  if (
    typeof jti !== 'string' ||
    jti.length === 0 ||
    typeof iat !== 'number' ||
    !Number.isInteger(iat)
  ) {
    return fail('malformed');
  }
  if (htm !== expected.htm) return fail('htm_mismatch');
  if (htu !== normaliseHtu(expected.htu)) return fail('htu_mismatch');
  const now = Math.floor((expected.now ?? new Date()).getTime() / 1000);
  if (
    iat < now - (expected.maxAgeSeconds ?? 300) ||
    iat > now + (expected.maxFutureSkewSeconds ?? DEFAULT_FUTURE_SKEW_SECONDS)
  )
    return fail('stale');
  if (expected.nonce !== undefined && nonce !== expected.nonce) return fail('nonce_mismatch');
  if (expected.accessToken !== undefined && ath !== base64url(sha256(text(expected.accessToken)))) {
    return fail('ath_mismatch');
  }
  const jkt = jwkThumbprint(jwk);
  if (expected.jkt !== undefined && !equal(jkt, expected.jkt)) return fail('key_mismatch');
  return { ok: true, jkt, jti, iat };
}
