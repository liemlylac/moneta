import { MemoryKeyStore, jwkThumbprint } from '@moneta/crypto';
import { ENDPOINTS, type Endpoint } from '@moneta/protocol';
import { fromBase64url, toBase64url } from '@moneta/schema';
import { expect, it } from 'vitest';
import {
  createServerSetup,
  serverRegistrationResponse,
  serverStartLogin,
  serverFinishLogin,
} from '../../../crypto/src/opaque.js';
import { discover } from '../../src/client/discovery.js';
import { createEmailAuth } from '../../src/client/login.js';
import type { HttpRequest, StoredSession } from '../../src/client/request.js';
import { MemoryTrustStore } from '../../src/local/trust-store.js';

it('registers and logs in using real OPAQUE through discovery and the request client', async () => {
  const serverName = 'home.example';
  const identity = { email: 'a@b.c', serverName, userId: 'u_alice' };
  const secret = 'a private password';
  const setup = await createServerSetup();
  const doc = {
    serverName,
    apiBase: 'https://api.home.example',
    versions: ['v1'],
    capabilities: [],
    registration: {
      enabled: true,
      requiresToken: true,
      requiresEmailVerification: true,
      captcha: { provider: 'none' },
    },
    terms: { required: true, documents: [] },
    serverKey: `ed25519:${toBase64url(new Uint8Array(32))}`,
  };
  const discovered = await discover(serverName, new MemoryTrustStore(), async ({ url }) => ({
    status: 200,
    url,
    body: new TextEncoder().encode(JSON.stringify(doc)),
  }));
  if (discovered.status !== 'ready') throw new Error('discovery failed');
  const keys = new MemoryKeyStore();
  const jkt = toBase64url(jwkThumbprint(await keys.generateSigningKey()));
  const b64 = (value: unknown) => toBase64url(new TextEncoder().encode(JSON.stringify(value)));
  let issued = 0;
  const session = () => ({
    userId: identity.userId,
    accessToken: `${b64({ issued: ++issued })}.${b64({ cnf: { jkt } })}.sig`,
    refreshToken: `refresh-${String(issued)}`,
    expiresIn: 600,
    provisional: true,
  });
  let record: string | null = null;
  let verified = false;
  let state = '';
  let finishes = 0;
  let clock = Date.now();
  let saved: StoredSession | null = null;
  const reply = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const send = async ({ url, body, headers }: HttpRequest) => {
    expect(url.startsWith(doc.apiBase)).toBe(true);
    expect(body ?? '').not.toContain(secret);
    const e = ENDPOINTS.find((entry) => url.endsWith(entry.path));
    if (!e) throw new Error('unexpected endpoint');
    const input = e.body?.parse(JSON.parse(body ?? '{}')) as Record<string, string> | undefined;
    const proof = JSON.parse(
      new TextDecoder().decode(fromBase64url(headers.dpop?.split('.')[0] ?? '')),
    ) as { jwk: Awaited<ReturnType<typeof keys.publicKey>> };
    expect(toBase64url(jwkThumbprint(proof.jwk))).toBe(jkt);
    switch (e.id) {
      case 'auth.registerStart':
        expect(input).toMatchObject({
          email: identity.email,
          registrationToken: 'invite',
          termsAccepted: true,
        });
        return reply({
          flowId: 'signup',
          registrationResponse: await serverRegistrationResponse({
            setup,
            userId: identity.userId,
            request: input!.registrationRequest!,
          }),
        });
      case 'auth.registerFinish':
        expect(input?.flowId).toBe('signup');
        record = input!.registrationRecord!;
        return reply({ status: 'pending' });
      case 'auth.verifyEmail':
        expect(input?.code).toBe('mail-code');
        verified = true;
        return reply({ status: 'verified' });
      case 'auth.loginStart': {
        const started = await serverStartLogin({
          setup,
          record: verified && input?.email === identity.email ? record : null,
          request: input!.loginRequest!,
          identity: { ...identity, email: input!.email! },
        });
        state = started.state;
        return reply({ flowId: 'login', loginResponse: started.message });
      }
      case 'auth.loginFinish':
        expect(input?.flowId).toBe('login');
        await serverFinishLogin({ state, finishRequest: input!.loginFinish!, identity });
        finishes++;
        return reply(session());
      case 'auth.refresh':
        expect(input?.refreshToken).toBe(`refresh-${String(issued)}`);
        return reply(session());
      case 'auth.logout':
        expect(headers.authorization).toBeDefined();
        return reply({});
      default:
        return reply({ error: { code: 'forbidden', message: '', retryable: false } }, 403);
    }
  };
  const client = createEmailAuth(discovered.server, {
    keys,
    send,
    now: () => clock,
    saveSession: async (value) => {
      saved = value;
    },
  });
  const input = { email: ' A@B.C ', password: secret };
  expect(await client.registerEmail({ ...input, token: 'invite', termsAccepted: true })).toEqual({
    status: 'pending',
  });
  expect(saved).toBeNull();
  await expect(client.loginEmail(input)).rejects.toThrow();
  await client.verifyEmail('mail-code');
  await expect(client.loginEmail({ ...input, password: 'wrong' })).rejects.toThrow();
  await expect(client.loginEmail({ ...input, email: 'unknown@b.c' })).rejects.toThrow();
  expect(finishes).toBe(0);
  expect(await client.loginEmail(input)).toMatchObject({
    provisional: true,
    userId: identity.userId,
  });
  expect(saved).toMatchObject({ session: { refreshToken: 'refresh-1' } });
  const list = ENDPOINTS.find((e) => e.id === 'devices.list') as Endpoint;
  clock += 600_000;
  await expect(client.request.call(list)).rejects.toMatchObject({ details: { code: 'forbidden' } });
  expect(saved).toMatchObject({ session: { refreshToken: 'refresh-2' } });
  await client.logout();
  expect(saved).toBeNull();
});
