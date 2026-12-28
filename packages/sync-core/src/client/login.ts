import {
  canonicalEmail,
  clientFinishLogin,
  clientFinishRegistration,
  clientStartLogin,
  clientStartRegistration,
} from '@moneta/crypto';
import { AUTH_ENDPOINTS, type Session } from '@moneta/protocol';
import { z } from 'zod';
import { registrationBlock, type DiscoveredServer } from './discovery.js';
import { createRequestClient, type RequestClientOptions } from './request.js';

type AuthEndpoint = (typeof AUTH_ENDPOINTS)[number];
const endpoint = <I extends AuthEndpoint['id']>(id: I) => {
  const found = AUTH_ENDPOINTS.find((entry) => entry.id === id);
  if (!found) throw new Error('missing auth endpoint');
  return found as Extract<AuthEndpoint, { id: I }>;
};
const credentials = z.strictObject({ email: z.string(), password: z.string().min(1) });
const signup = credentials.extend({
  token: z.string().min(1).optional(),
  captcha: z.string().min(1).optional(),
  termsAccepted: z.boolean().optional(),
});

// The caller supplies an already generated device key, including on an existing device.
export function createEmailAuth(
  server: DiscoveredServer,
  options: Omit<RequestClientOptions, 'apiBase'>,
) {
  const request = createRequestClient({ ...options, apiBase: server.apiBase });

  async function registerEmail(input: z.input<typeof signup>) {
    const { email: raw, password, token, captcha, termsAccepted } = signup.parse(input);
    const blocked = registrationBlock(server, {
      ...(token === undefined ? {} : { token }),
      ...(captcha === undefined ? {} : { captcha }),
      ...(termsAccepted === undefined ? {} : { termsAccepted }),
    });
    if (blocked) throw new Error(`registration: ${blocked}`);
    const email = canonicalEmail(raw);
    const step = await clientStartRegistration(password);
    const start = await request.call(endpoint('auth.registerStart'), {
      body: {
        email,
        registrationRequest: step.message,
        registrationToken: token,
        captchaToken: captcha,
        termsAccepted,
      },
    });
    const registrationRecord = await clientFinishRegistration({
      password,
      state: step.state,
      response: start.registrationResponse,
      identity: { email, serverName: server.serverName },
    });
    const result = await request.call(endpoint('auth.registerFinish'), {
      body: { flowId: start.flowId, registrationRecord },
    });
    if (result.status === 'registered') await request.adoptSession(result.session);
    return result;
  }

  async function loginEmail(input: z.input<typeof credentials>): Promise<Session> {
    const { email: raw, password } = credentials.parse(input);
    const email = canonicalEmail(raw);
    const step = await clientStartLogin(password);
    const start = await request.call(endpoint('auth.loginStart'), {
      body: { email, loginRequest: step.message },
    });
    const { finishRequest, sessionKey } = await clientFinishLogin({
      password,
      state: step.state,
      response: start.loginResponse,
      identity: { email, serverName: server.serverName },
    });
    sessionKey.fill(0);
    const session = await request.call(endpoint('auth.loginFinish'), {
      body: { flowId: start.flowId, loginFinish: finishRequest },
    });
    await request.adoptSession(session);
    return session;
  }

  async function verifyEmail(code: string) {
    return request.call(endpoint('auth.verifyEmail'), { body: { code } });
  }

  async function logout(): Promise<void> {
    await request.call(endpoint('auth.logout'));
    await request.adoptSession(null);
  }

  return { registerEmail, loginEmail, verifyEmail, logout, request };
}
