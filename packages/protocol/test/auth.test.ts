import { toBase64url } from '@moneta/schema';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as S from '../src/index.js';

const b64 = (n: number) => toBase64url(new Uint8Array(n).fill(7));
const lengths = (n: number) => [b64(n - 1), b64(n + 1), `${b64(n)}=`];
const jwt = 'eyJh.eyJz.c2ln';
const session = {
  ...{ userId: 'u_abc234', accessToken: jwt, refreshToken: 'r', expiresIn: 900 },
  provisional: true,
};
const flowId = 'flow';
const email = 'a@example.com';
const signUp = { registrationToken: 't', termsAccepted: true };
const registrationRequest = b64(32);
const registrationRecord = b64(192);
const loginRequest = b64(96);
const loginFinish = b64(64);
const registration = { flowId, registrationResponse: b64(64) };
const login = { flowId, loginResponse: b64(320) };
const finish = { flowId, registrationRecord };
const callback = { state: 's', code: 'c' };

// Values of the right type that break the rule of a field.
const BAD: Record<string, unknown[]> = {
  ...{ email: ['', ' a@x', 'a@x ', 'A@x', 'ａ@x'], userId: ['abc', 'u_ABC'] },
  ...{ flowId: [''], code: [''], state: [''], error: [''], refreshToken: [''] },
  ...{ registrationToken: [''], captchaToken: [''] },
  ...{ accessToken: ['', 'a.b', 'a.b.', 'a.b.c.d'], idToken: ['', 'a.b', 'a..c'] },
  ...{ expiresIn: [0, -1, 1.5], status: ['', 'other'] },
  registrationRequest: lengths(32),
  registrationResponse: lengths(64),
  registrationRecord: lengths(192),
  loginRequest: lengths(96),
  loginResponse: lengths(320),
  loginFinish: lengths(64),
  ...{ random32: lengths(32), code_challenge: lengths(32), dpop_jkt: lengths(32) },
  codeVerifier: ['a'.repeat(42), 'a'.repeat(129), `${'a'.repeat(42)}+`],
  redirect_uri: [
    '',
    '/sso',
    'example.com',
    'moneta:',
    ' moneta://sso',
    'moneta://sso#x',
    'http://',
  ],
};
const OPTIONAL = ['registrationToken', 'captchaToken', 'termsAccepted'];

// Copied from client-api.md § Auth and § SSO.
const TABLE = `
auth.registerStart          POST /auth/register/start           dpop
auth.registerFinish         POST /auth/register/finish          dpop
auth.verifyEmail            POST /auth/register/verify-email    dpop
auth.loginStart             POST /auth/login/start              dpop
auth.loginFinish            POST /auth/login/finish             dpop
auth.refresh                POST /auth/refresh                  dpop
auth.logout                 POST /auth/logout                   dpop
auth.passwordLoginStart     POST /auth/password/login/start     dpop
auth.passwordRegisterStart  POST /auth/password/register/start  dpop
auth.passwordRegisterFinish POST /auth/password/register/finish dpop
auth.resetRequest           POST /auth/password/reset/request   none
auth.resetStart             POST /auth/password/reset/start     dpop
auth.resetFinish            POST /auth/password/reset/finish    dpop
sso.native                  POST /sso/{provider}/native         dpop
sso.start                   GET  /sso/{provider}/start          none
sso.callback                GET  /sso/{provider}/callback       none
sso.callbackForm            POST /sso/{provider}/callback       none
sso.exchange                POST /sso/{provider}/exchange       dpop`;

const startQuery = {
  ...{ redirect_uri: 'moneta://sso', code_challenge: b64(32) },
  ...{ dpop_jkt: b64(32), random32: b64(32) },
};
const rows: [id: string, request: object | undefined, response: object | undefined][] = [
  [
    'auth.registerStart',
    { email, registrationRequest, captchaToken: 'c', ...signUp },
    registration,
  ],
  ['auth.registerFinish', finish, { status: 'registered', session }],
  ['auth.verifyEmail', { code: 'c' }, { status: 'verified' }],
  ['auth.loginStart', { email, loginRequest }, login],
  ['auth.loginFinish', { flowId, loginFinish }, session],
  ['auth.refresh', { refreshToken: 'r' }, session],
  ['auth.logout', undefined, {}],
  ['auth.passwordLoginStart', { loginRequest }, login],
  ['auth.passwordRegisterStart', { flowId, loginFinish, registrationRequest }, registration],
  ['auth.passwordRegisterFinish', finish, {}],
  ['auth.resetRequest', { email }, { status: 'pending' }],
  ['auth.resetStart', { email, code: 'c', registrationRequest }, registration],
  ['auth.resetFinish', finish, {}],
  ['sso.native', { idToken: jwt, random32: b64(32), ...signUp }, session],
  ['sso.start', startQuery, undefined],
  ['sso.callback', callback, undefined],
  ['sso.callbackForm', callback, undefined],
  ['sso.exchange', { code: 'c', codeVerifier: 'a'.repeat(43), ...signUp }, session],
];
const all: readonly S.Endpoint[] = [...S.AUTH_ENDPOINTS, ...S.SSO_ENDPOINTS];
const byId = (id: string) => S.ENDPOINTS.find((e) => e.id === id)!;
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

it('registers exactly the endpoints of § Auth and § SSO', () => {
  const actual = all.map((e) => [e.id, e.method, e.path, e.auth]);
  expect(actual).toEqual(
    TABLE.trim()
      .split('\n')
      .map((line) => line.split(/ +/)),
  );
  expect(rows.map(([id]) => id)).toEqual(all.map((e) => e.id));
  for (const e of all) expect([byId(e.id), e.role]).toEqual([e, 'generic']);
});

describe.each(rows)('%s', (id, request, response) => {
  const endpoint = byId(id);
  const input = endpoint.body ?? endpoint.query;

  it('takes its request and refuses each broken field', () => {
    expect(Boolean(input)).toBe(Boolean(request));
    if (!input) return;
    expect(input.parse(request)).toEqual(request);
    const open = id.startsWith('sso.callback');
    expect(ok(input, { ...request, extra: 'x' })).toBe(open);
    for (const key of Object.keys(request!)) {
      for (const bad of [null, {}, ...(BAD[key] ?? [])])
        expect(ok(input, { ...request, [key]: bad }), `${key}: ${String(bad)}`).toBe(false);
      expect(ok(input, { ...request, [key]: undefined }), key).toBe(OPTIONAL.includes(key));
    }
  });

  it('takes its response, strips unknown keys and refuses each broken field', () => {
    expect(endpoint.response.parse(response && { ...response, extra: 1 })).toEqual(response);
    expect(ok(endpoint.response, response ? null : {})).toBe(false);
    for (const key of Object.keys(response ?? {})) {
      for (const bad of [undefined, null, ...(BAD[key] ?? [])])
        expect(ok(endpoint.response, { ...response, [key]: bad }), key).toBe(false);
    }
  });
});

it('parses a session and a pending registration', () => {
  expect(S.Session.parse({ ...session, extra: 1 })).toEqual(session);
  for (const key of Object.keys(session))
    expect(ok(S.Session, { ...session, [key]: undefined }), key).toBe(false);
  expect(ok(S.Session, { ...session, provisional: 'true' })).toBe(false);
  const { response } = byId('auth.registerFinish');
  expect(response.parse({ status: 'pending', session })).toEqual({ status: 'pending' });
  expect(ok(response, { status: 'registered' })).toBe(false);
});

it('takes exactly one of code and error at a callback, and only the two providers', () => {
  for (const schema of [byId('sso.callback').query!, byId('sso.callbackForm').body!]) {
    expect(schema.parse({ state: 's', error: 'denied', user: '{}' })).toEqual({
      state: 's',
      error: 'denied',
    });
    expect(ok(schema, { state: 's' })).toBe(false);
    expect(ok(schema, { ...callback, error: 'denied' })).toBe(false);
  }
  for (const { params } of S.SSO_ENDPOINTS) {
    expect(ok(params, { provider: 'google' }) && ok(params, { provider: 'apple' })).toBe(true);
    for (const bad of [{ provider: 'github' }, {}, { provider: 'apple', extra: 1 }])
      expect(ok(params, bad)).toBe(false);
  }
  const web = { ...startQuery, redirect_uri: 'https://app.example.com/cb?a=1' };
  expect(ok(byId('sso.start').query!, web)).toBe(true);
});

it('takes no password, secret or recovery phrase in any DTO', () => {
  const keys = new Set<string>();
  const walk = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    const { properties } = node as { properties?: object };
    for (const key of Object.keys(properties ?? {})) keys.add(key);
    Object.values(node).forEach(walk);
  };
  for (const e of [...all, ...S.DEVICES_ENDPOINTS] as S.Endpoint[])
    for (const schema of [e.params, e.query, e.body, e.response])
      if (schema) walk(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }));
  expect([...keys]).toEqual(expect.arrayContaining(['loginFinish', 'accessToken', 'dskPub']));
  const banned = /password|secret|mnemonic|recovery_?key/i;
  expect([...keys].filter((key) => banned.test(key))).toEqual([]);
});
