import { MemoryKeyStore, jwkThumbprint } from '@moneta/crypto';
import { toBase64url } from '@moneta/schema';
import { expect, it, vi } from 'vitest';
import { createServerSetup, serverRegistrationResponse } from '../../crypto/src/opaque.js';
import { createEmailAuth } from '../src/client/login.js';
import type { DiscoveredServer } from '../src/client/discovery.js';
import type { HttpRequest } from '../src/client/request.js';

const server: DiscoveredServer = {
  serverName: 'home.example',
  apiBase: 'https://api.example',
  capabilities: new Set(),
  registration: {
    enabled: true,
    requiresToken: false,
    requiresEmailVerification: false,
    captcha: { provider: 'none' },
  },
  terms: { required: false, documents: [] },
};
const credentials = { email: ' A@B.C ', password: 'password' };
const reply = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const denied = () => reply({ error: { code: 'forbidden', message: '', retryable: false } }, 403);

async function fixture(selected = server) {
  const keys = new MemoryKeyStore();
  const jkt = toBase64url(jwkThumbprint(await keys.generateSigningKey()));
  const b64 = (value: unknown) => toBase64url(new TextEncoder().encode(JSON.stringify(value)));
  const session = {
    userId: 'u_alice',
    accessToken: `${b64({})}.${b64({ cnf: { jkt } })}.sig`,
    refreshToken: 'refresh',
    expiresIn: 600,
    provisional: true,
  };
  const send = vi.fn(async (_request: HttpRequest) => denied());
  const saveSession = vi.fn(async () => {});
  const client = createEmailAuth(selected, { keys, send, saveSession });
  return { client, send, saveSession, session };
}

it.each([
  [{ ...server, registration: { ...server.registration, enabled: false } }, 'disabled'],
  [{ ...server, registration: { ...server.registration, requiresToken: true } }, 'token_required'],
  [{ ...server, terms: { ...server.terms, required: true } }, 'terms_required'],
  [
    {
      ...server,
      registration: {
        ...server.registration,
        captcha: { provider: 'hcaptcha' as const, siteKey: 'key' },
      },
    },
    'captcha_required',
  ],
] as const)('blocks registration before sending credentials (%s)', async (selected, code) => {
  const { client, send } = await fixture(selected);
  await expect(client.registerEmail(credentials)).rejects.toThrow(code);
  expect(send).not.toHaveBeenCalled();
});

it('validates input locally and propagates registration and login refusals', async () => {
  const { client, send, saveSession } = await fixture();
  await expect(client.registerEmail({ ...credentials, password: '' })).rejects.toThrow();
  await expect(client.loginEmail({ ...credentials, email: ' ' })).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  await expect(client.registerEmail(credentials)).rejects.toMatchObject({
    details: { code: 'forbidden' },
  });
  await expect(client.loginEmail(credentials)).rejects.toMatchObject({
    details: { code: 'forbidden' },
  });
  for (const [request] of send.mock.calls) {
    expect(request.body).not.toContain(credentials.password);
    expect(JSON.parse(request.body ?? '{}')).toMatchObject({ email: 'a@b.c' });
  }
  expect(saveSession).not.toHaveBeenCalled();
});

it('validates email verification and propagates verification and logout failures', async () => {
  const { client, send, saveSession, session } = await fixture();
  await expect(client.verifyEmail('')).rejects.toMatchObject({ failure: 'invalid_request' });
  expect(send).not.toHaveBeenCalled();
  await expect(client.verifyEmail('code')).rejects.toMatchObject({
    details: { code: 'forbidden' },
  });
  send.mockResolvedValueOnce(reply({ status: 'verified', extra: true }));
  expect(await client.verifyEmail('code')).toEqual({ status: 'verified' });
  await expect(client.logout()).rejects.toMatchObject({ failure: 'no_session' });
  await client.request.adoptSession(session);
  await expect(client.logout()).rejects.toMatchObject({ details: { code: 'forbidden' } });
  expect(saveSession).toHaveBeenCalledTimes(1);
  send.mockResolvedValueOnce(reply({}));
  await client.logout();
  expect(saveSession).toHaveBeenLastCalledWith(null);
});

it('adopts immediate registration only when bound to this device', async () => {
  const setup = await createServerSetup();
  const { client, send, saveSession, session } = await fixture();
  const start = async (request: HttpRequest) => {
    const { registrationRequest } = JSON.parse(request.body ?? '{}') as {
      registrationRequest: string;
    };
    return reply({
      flowId: 'f',
      registrationResponse: await serverRegistrationResponse({
        setup,
        userId: session.userId,
        request: registrationRequest,
      }),
    });
  };
  send
    .mockImplementationOnce(start)
    .mockResolvedValueOnce(
      reply({ status: 'registered', session: { ...session, accessToken: 'a.e30.c' } }),
    );
  await expect(client.registerEmail(credentials)).rejects.toMatchObject({
    failure: 'session_rejected',
  });
  expect(saveSession).not.toHaveBeenCalled();
  send
    .mockImplementationOnce(start)
    .mockResolvedValueOnce(reply({ status: 'registered', session }));
  expect(await client.registerEmail(credentials)).toEqual({ status: 'registered', session });
  expect(saveSession).toHaveBeenCalledWith(expect.objectContaining({ session }));
});
