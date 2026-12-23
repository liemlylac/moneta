import { describe, expect, expectTypeOf, it } from 'vitest';
import * as lib from '@serenity-kit/opaque';
import * as o from '../src/opaque.js';

const PW = 'correct horse battery staple';
const ME = { email: 'alice@example.com', serverName: 'a.example' };
const USER_ID = '0193b0a0-0000-7000-8000-000000000001';
const flip = (s: string) => s.slice(0, 20) + (s[20] === 'A' ? 'B' : 'A') + s.slice(21);
const fails = (p: Promise<unknown>, e: string | typeof o.OpaqueError = o.OpaqueError) =>
  expect(p).rejects.toThrow(e);
type Arg<F extends (p: never) => unknown> = Parameters<F>[0];
type Tamper = Partial<Record<'response' | 'finish', (s: string) => string>>;
const setup = await o.createServerSetup();

async function register(password = PW, ksf?: 'memory-constrained') {
  const start = await o.clientStartRegistration(password);
  const req = { setup, userId: USER_ID, request: start.message };
  const response = await o.serverRegistrationResponse(req);
  if (!ksf)
    return o.clientFinishRegistration({ password, state: start.state, response, identity: ME });
  await lib.ready;
  const args = { password, clientRegistrationState: start.state, registrationResponse: response };
  const identifiers = { client: `login:${ME.email}`, server: ME.serverName };
  return lib.client.finishRegistration({ ...args, identifiers, keyStretching: ksf })
    .registrationRecord;
}

async function login(
  record: string | null,
  password = PW,
  identity = ME,
  t: Tamper = {},
  su = setup,
  userId = USER_ID,
) {
  const c = await o.clientStartLogin(password);
  const request = c.message;
  const s = await o.serverStartLogin({
    setup: su,
    record,
    request,
    identity: { ...identity, userId },
  });
  const response = t.response ? t.response(s.message) : s.message;
  const f = await o.clientFinishLogin({ password, state: c.state, response, identity });
  const finishRequest = t.finish ? t.finish(f.finishRequest) : f.finishRequest;
  const serverKey = await o.serverFinishLogin({ state: s.state, finishRequest, identity });
  return { finish: f, serverKey };
}

const record = await register();

describe('OPAQUE wrappers', () => {
  it('logs in: equal fresh 64-byte session keys, no export_key, NFKC password', async () => {
    const a = await login(record);
    const b = await login(record);
    expect(a.finish.sessionKey).toHaveLength(64);
    expect(a.finish.sessionKey).toEqual(a.serverKey);
    expect(b.finish.sessionKey).not.toEqual(a.finish.sessionKey);
    expect(Object.keys(a.finish).sort()).toEqual(['finishRequest', 'sessionKey']);
    const rec = await register('mật khẩu đúng');
    await expect(login(rec, 'mật khẩu đúng'.normalize('NFD'))).resolves.toBeDefined();
  });

  it('fails a wrong password, other user / server / setup / KSF, an unknown account', async () => {
    await fails(login(record, 'wrong password'), 'login failed');
    await fails(login(record, PW, ME, {}, setup, 'someone-else'));
    await fails(login(record, PW, { ...ME, serverName: 'b.example' }));
    await fails(login(record, PW, ME, {}, await o.createServerSetup()));
    await fails(login(null), 'login failed');
    const ksf = { memory: 19456, iterations: 2, parallelism: 1 };
    expect(o.OPAQUE_KEY_STRETCHING).toEqual({ 'argon2id-custom': ksf });
    await fails(login(await register(PW, 'memory-constrained')));
  });

  it('fails tampered or malformed messages, an empty password or identity', async () => {
    await fails(login(record, PW, ME, { response: flip }));
    await fails(login(record, PW, ME, { finish: flip }), 'server login finish failed');
    await fails(login(flip(record)));
    const bad = { state: '!', response: '!', identity: ME };
    await fails(o.serverRegistrationResponse({ setup, userId: USER_ID, request: '!' }));
    await fails(o.clientFinishRegistration({ password: PW, ...bad }));
    const serverIdentity = { ...ME, userId: USER_ID };
    await fails(o.serverStartLogin({ setup: '!', record, request: '!', identity: serverIdentity }));
    await fails(o.serverFinishLogin({ state: '!', finishRequest: '!', identity: ME }));
    await fails(o.clientStartRegistration(''), 'password is empty');
    await fails(o.clientStartLogin(''), 'password is empty');
    const noServer = { ...bad, password: PW, identity: { ...ME, serverName: '' } };
    await fails(o.clientFinishLogin(noServer), 'serverName is required');
  });

  it('never gives the server the password (API shape)', async () => {
    expectTypeOf<Arg<typeof o.serverRegistrationResponse>>().not.toHaveProperty('password');
    expectTypeOf<Arg<typeof o.serverStartLogin>>().not.toHaveProperty('password');
    expectTypeOf<Arg<typeof o.serverFinishLogin>>().not.toHaveProperty('password');
    const reg = (await o.clientStartRegistration(PW)).message;
    for (const m of [reg, (await o.clientStartLogin(PW)).message, record])
      expect(Buffer.from(m, 'base64url').toString('latin1')).not.toContain(PW);
  });
});
