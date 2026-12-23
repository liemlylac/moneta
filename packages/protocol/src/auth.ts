import { base64urlBytes, UserId } from '@moneta/schema';
import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

const text = z.string().min(1);
const jwt = z.string().regex(/^[\w-]+\.[\w-]+\.[\w-]+$/, 'expected a compact JWT');
const email = text.refine(
  (value) => value === value.normalize('NFKC').trim().toLowerCase(),
  'expected a canonical email',
);
const bytes32 = base64urlBytes(32);
const registrationRequest = base64urlBytes(32);
const registrationResponse = base64urlBytes(64);
const registrationRecord = base64urlBytes(192);
const loginRequest = base64urlBytes(96);
const loginResponse = base64urlBytes(320);
const loginFinish = base64urlBytes(64);

export const Session = z.object({
  userId: UserId,
  accessToken: jwt,
  refreshToken: text,
  expiresIn: z.int().positive(),
  provisional: z.boolean(),
});
export type Session = z.infer<typeof Session>;

const empty = z.object({});
const pending = z.object({ status: z.literal('pending') });
const registered = z.object({ status: z.literal('registered'), session: Session });
const registration = z.object({ flowId: text, registrationResponse });
const login = z.object({ flowId: text, loginResponse });
const signUp = { registrationToken: text.optional(), termsAccepted: z.boolean().optional() };
const finish = { flowId: text, registrationRecord };
const reset = { email, code: text, registrationRequest };
const start = { email, registrationRequest, captchaToken: text.optional(), ...signUp };

const proof = <const I extends string, const P extends string>(id: I, path: P) =>
  ({ id, path, method: 'POST', role: 'generic', auth: 'dpop' }) as const;

const post = <
  const I extends string,
  const P extends string,
  const B extends z.ZodRawShape,
  R extends z.ZodType,
>(
  id: I,
  path: P,
  fields: B,
  response: R,
) => defineEndpoint({ ...proof(id, path), body: z.strictObject(fields), response });

export const AUTH_ENDPOINTS = [
  post('auth.registerStart', '/auth/register/start', start, registration),
  post(
    'auth.registerFinish',
    '/auth/register/finish',
    finish,
    z.discriminatedUnion('status', [pending, registered]),
  ),
  post(
    'auth.verifyEmail',
    '/auth/register/verify-email',
    { code: text },
    z.object({ status: z.literal('verified') }),
  ),
  post('auth.loginStart', '/auth/login/start', { email, loginRequest }, login),
  post('auth.loginFinish', '/auth/login/finish', { flowId: text, loginFinish }, Session),
  post('auth.refresh', '/auth/refresh', { refreshToken: text }, Session),
  defineEndpoint({ ...proof('auth.logout', '/auth/logout'), response: empty }),
  post('auth.passwordLoginStart', '/auth/password/login/start', { loginRequest }, login),
  post(
    'auth.passwordRegisterStart',
    '/auth/password/register/start',
    { flowId: text, loginFinish, registrationRequest },
    registration,
  ),
  post('auth.passwordRegisterFinish', '/auth/password/register/finish', finish, empty),
  defineEndpoint({
    ...proof('auth.resetRequest', '/auth/password/reset/request'),
    auth: 'none',
    body: z.strictObject({ email }),
    response: pending,
  }),
  post('auth.resetStart', '/auth/password/reset/start', reset, registration),
  post('auth.resetFinish', '/auth/password/reset/finish', finish, empty),
];

const params = z.strictObject({ provider: z.enum(['google', 'apple']) });

// RFC 3986 absolute-URI: a scheme, no fragment. The allow-list check is the server's.
const absoluteUri = z
  .string()
  .refine(
    (value) => /^[a-z][a-z0-9+.-]*:[^\s#]+$/i.test(value) && z.url().safeParse(value).success,
    'expected an absolute URI',
  );

// The provider sends these, so unknown parameters are ignored.
const callback = z
  .object({ state: text, code: text.optional(), error: text.optional() })
  .refine((c) => (c.code === undefined) !== (c.error === undefined), 'one of code and error');

const startQuery = z.strictObject({
  redirect_uri: absoluteUri,
  code_challenge: bytes32,
  dpop_jkt: bytes32,
  random32: bytes32,
});
const native = z.strictObject({ idToken: jwt, random32: bytes32, ...signUp });
const codeVerifier = z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/);
const exchange = z.strictObject({ code: text, codeVerifier, ...signUp });

// A 302 with no JSON.
const redirect = { auth: 'none', params, response: z.undefined() } as const;
const startPath = '/sso/{provider}/start';
const callbackPath = '/sso/{provider}/callback';

export const SSO_ENDPOINTS = [
  defineEndpoint({
    ...proof('sso.native', '/sso/{provider}/native'),
    params,
    body: native,
    response: Session,
  }),
  defineEndpoint({
    ...proof('sso.start', startPath),
    ...redirect,
    method: 'GET',
    query: startQuery,
  }),
  defineEndpoint({
    ...proof('sso.callback', callbackPath),
    ...redirect,
    method: 'GET',
    query: callback,
  }),
  defineEndpoint({ ...proof('sso.callbackForm', callbackPath), ...redirect, body: callback }),
  defineEndpoint({
    ...proof('sso.exchange', '/sso/{provider}/exchange'),
    params,
    body: exchange,
    response: Session,
  }),
];
