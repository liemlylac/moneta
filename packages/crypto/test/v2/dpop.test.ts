import { describe, expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { text } from '../../src/v2/encoding.js';
import {
  base64url,
  createDpopProof,
  fromBase64url,
  jwkThumbprint,
  normaliseHtu,
  verifyDpopProof,
} from '../../src/v2/dpop.js';
import { MemoryKeyStore } from '../../src/v2/testing/memory-keystore.js';

const htm = 'POST';
const htu = 'https://api.example.com/_moneta/client/v1/sync/space/batch';
const now = new Date('2026-12-15T10:00:00Z');

async function deviceStore() {
  const store = new MemoryKeyStore();
  const jwk = await store.generateSigningKey();
  return { store, jkt: jwkThumbprint(jwk) };
}

function tamperPayload(proof: string, change: Record<string, unknown>): string {
  const [h = '', p = '', s = ''] = proof.split('.');
  const payload = JSON.parse(new TextDecoder().decode(fromBase64url(p))) as Record<string, unknown>;
  return [h, base64url(text(JSON.stringify({ ...payload, ...change }))), s].join('.');
}

describe('JWK thumbprint (RFC 7638)', () => {
  it('hashes the canonical JSON of the required members', () => {
    const jwk = { kty: 'EC', crv: 'P-256', x: 'abc', y: 'def' } as const;
    const expected = sha256(text('{"crv":"P-256","kty":"EC","x":"abc","y":"def"}'));
    expect(bytesToHex(jwkThumbprint(jwk))).toBe(bytesToHex(expected));
  });
});

describe('DPoP proofs', () => {
  it('creates a proof that verifies and reports the key thumbprint', async () => {
    const { store, jkt } = await deviceStore();
    const proof = await createDpopProof(store, { htm, htu, nonce: 'n1', accessToken: 'tok' }, now);
    const result = verifyDpopProof(proof, { htm, htu, nonce: 'n1', accessToken: 'tok', jkt, now });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.jkt).toEqual(jkt);
  });

  it('ignores query and fragment in htu', async () => {
    const { store } = await deviceStore();
    const proof = await createDpopProof(store, { htm, htu: `${htu}?since=4#x` }, now);
    expect(verifyDpopProof(proof, { htm, htu, now }).ok).toBe(true);
    expect(normaliseHtu(`${htu}?a=1`)).toBe(htu);
  });

  it.each([
    ['method', { htm: 'GET' }, 'htm_mismatch'],
    ['URL', { htu: 'https://api.example.com/_moneta/client/v1/other' }, 'htu_mismatch'],
    ['nonce', { nonce: 'n2' }, 'nonce_mismatch'],
    ['access token', { accessToken: 'other' }, 'ath_mismatch'],
  ] as const)('fails for another %s', async (_, change, reason) => {
    const { store } = await deviceStore();
    const proof = await createDpopProof(store, { htm, htu, nonce: 'n1', accessToken: 'tok' }, now);
    expect(
      verifyDpopProof(proof, { htm, htu, nonce: 'n1', accessToken: 'tok', now, ...change }),
    ).toEqual({
      ok: false,
      reason,
    });
  });

  it('fails for another key', async () => {
    const { store } = await deviceStore();
    const other = await deviceStore();
    const proof = await createDpopProof(store, { htm, htu }, now);
    expect(verifyDpopProof(proof, { htm, htu, now, jkt: other.jkt })).toEqual({
      ok: false,
      reason: 'key_mismatch',
    });
  });

  it('fails when stale or from the future', async () => {
    const { store } = await deviceStore();
    const proof = await createDpopProof(store, { htm, htu }, now);
    const later = new Date(now.getTime() + 301_000);
    const earlier = new Date(now.getTime() - 61_000);
    expect(verifyDpopProof(proof, { htm, htu, now: later })).toEqual({
      ok: false,
      reason: 'stale',
    });
    expect(verifyDpopProof(proof, { htm, htu, now: earlier })).toEqual({
      ok: false,
      reason: 'stale',
    });
  });

  it('fails when the payload or header is altered after signing', async () => {
    const { store } = await deviceStore();
    const proof = await createDpopProof(store, { htm, htu }, now);
    expect(verifyDpopProof(tamperPayload(proof, { htm: 'GET' }), { htm: 'GET', htu, now })).toEqual(
      {
        ok: false,
        reason: 'bad_signature',
      },
    );
    const other = await createDpopProof((await deviceStore()).store, { htm, htu }, now);
    const swapped = [other.split('.')[0], ...proof.split('.').slice(1)].join('.');
    expect(verifyDpopProof(swapped, { htm, htu, now })).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
  });

  it('rejects malformed proofs and bad headers', () => {
    expect(verifyDpopProof('a.b', { htm, htu, now })).toEqual({ ok: false, reason: 'malformed' });
    expect(verifyDpopProof('!!.@@.##', { htm, htu, now })).toEqual({
      ok: false,
      reason: 'malformed',
    });
    const header = base64url(text(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    const payload = base64url(text('{}'));
    expect(verifyDpopProof(`${header}.${payload}.AA`, { htm, htu, now })).toEqual({
      ok: false,
      reason: 'bad_header',
    });
  });
});
