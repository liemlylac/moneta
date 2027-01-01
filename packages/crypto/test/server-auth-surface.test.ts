import { describe, expect, expectTypeOf, it } from 'vitest';
import * as crypto from '../src/index.js';
import * as dpop from '../src/dpop.js';
import * as opaque from '../src/opaque.js';

const now = new Date('2026-12-31T12:00:00Z');
const claims = { htm: 'POST', htu: 'https://api.example.com/auth' };

describe('server auth package surface', () => {
  it('exports the server OPAQUE API and DPoP verifier with its public types', () => {
    expect(crypto.createServerSetup).toBe(opaque.createServerSetup);
    expect(crypto.serverRegistrationResponse).toBe(opaque.serverRegistrationResponse);
    expect(crypto.serverStartLogin).toBe(opaque.serverStartLogin);
    expect(crypto.serverFinishLogin).toBe(opaque.serverFinishLogin);
    expect(crypto.validateServerSetup).toBe(opaque.validateServerSetup);
    expect(crypto.OpaqueError).toBe(opaque.OpaqueError);
    expect(crypto.verifyDpopProof).toBe(dpop.verifyDpopProof);
    expectTypeOf<crypto.DpopExpectations>().toEqualTypeOf<dpop.DpopExpectations>();
    expectTypeOf<crypto.DpopFailure>().toEqualTypeOf<dpop.DpopFailure>();
    expectTypeOf<crypto.DpopResult>().toEqualTypeOf<dpop.DpopResult>();
  });

  it('validates real OPAQUE setup, completes registration and login, and rejects invalid input', async () => {
    const setup = await crypto.createServerSetup();
    await expect(crypto.validateServerSetup(setup)).resolves.toBeUndefined();
    await expect(crypto.validateServerSetup('bad setup')).rejects.toBeInstanceOf(
      crypto.OpaqueError,
    );

    const identity = { email: 'alice@example.com', serverName: 'api.example.com' };
    const serverIdentity = { ...identity, userId: '0193b0a0-0000-7000-8000-00000000000a' };
    const password = 'correct horse battery staple';
    const registration = await crypto.clientStartRegistration(password);
    const response = await crypto.serverRegistrationResponse({
      setup,
      userId: serverIdentity.userId,
      request: registration.message,
    });
    const record = await crypto.clientFinishRegistration({
      password,
      state: registration.state,
      response,
      identity,
    });
    const start = await crypto.clientStartLogin(password);
    const serverStart = await crypto.serverStartLogin({
      setup,
      record,
      request: start.message,
      identity: serverIdentity,
    });
    const clientFinish = await crypto.clientFinishLogin({
      password,
      state: start.state,
      response: serverStart.message,
      identity,
    });
    const serverKey = await crypto.serverFinishLogin({
      state: serverStart.state,
      finishRequest: clientFinish.finishRequest,
      identity,
    });
    expect(clientFinish.sessionKey).toEqual(serverKey);

    const wrongStart = await crypto.clientStartLogin('wrong password');
    const wrongServerStart = await crypto.serverStartLogin({
      setup,
      record,
      request: wrongStart.message,
      identity: serverIdentity,
    });
    await expect(
      crypto.clientFinishLogin({
        password: 'wrong password',
        state: wrongStart.state,
        response: wrongServerStart.message,
        identity,
      }),
    ).rejects.toBeInstanceOf(crypto.OpaqueError);
    await expect(
      crypto.serverRegistrationResponse({ setup, userId: '', request: registration.message }),
    ).rejects.toBeInstanceOf(crypto.OpaqueError);
  }, 60_000);

  it('verifies configured past and future DPoP bounds inclusively and rejects bad proofs or claims', async () => {
    const store = new crypto.MemoryKeyStore();
    const jwk = await store.generateSigningKey();
    const jkt = crypto.jwkThumbprint(jwk);
    const proof = await crypto.createDpopProof(store, claims, now);
    const verifyAt = (time: number, options: Partial<crypto.DpopExpectations> = {}) =>
      crypto.verifyDpopProof(proof, {
        ...claims,
        now: new Date(time * 1000),
        maxAgeSeconds: 120,
        maxFutureSkewSeconds: 30,
        jkt,
        ...options,
      });
    const issued = Math.floor(now.getTime() / 1000);
    expect(verifyAt(issued - 30).ok).toBe(true);
    expect(verifyAt(issued + 120).ok).toBe(true);
    expect(verifyAt(issued - 31)).toEqual({ ok: false, reason: 'stale' });
    expect(verifyAt(issued + 121)).toEqual({ ok: false, reason: 'stale' });
    expect(crypto.verifyDpopProof('bad.proof', { ...claims, now })).toEqual({
      ok: false,
      reason: 'malformed',
    });
    expect(crypto.verifyDpopProof(proof, { ...claims, htm: 'GET', now })).toEqual({
      ok: false,
      reason: 'htm_mismatch',
    });
    expect(crypto.verifyDpopProof(proof, { ...claims, now, jkt: new Uint8Array(32) })).toEqual({
      ok: false,
      reason: 'key_mismatch',
    });
  });

  it('keeps the default window and honours configured windows wider than the defaults', async () => {
    const store = new crypto.MemoryKeyStore();
    await store.generateSigningKey();
    const proof = await crypto.createDpopProof(store, claims, now);
    const issued = Math.floor(now.getTime() / 1000);
    const okAt = (time: number, options: Partial<crypto.DpopExpectations> = {}) =>
      crypto.verifyDpopProof(proof, { ...claims, now: new Date(time * 1000), ...options }).ok;
    expect(okAt(issued + 300)).toBe(true);
    expect(okAt(issued + 301)).toBe(false);
    expect(okAt(issued - 60)).toBe(true);
    expect(okAt(issued - 61)).toBe(false);
    const wide = { maxAgeSeconds: 900, maxFutureSkewSeconds: 600 };
    expect(okAt(issued + 900, wide)).toBe(true);
    expect(okAt(issued + 901, wide)).toBe(false);
    expect(okAt(issued - 600, wide)).toBe(true);
    expect(okAt(issued - 601, wide)).toBe(false);
  });
});
