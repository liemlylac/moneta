import * as lib from '@serenity-kit/opaque';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import * as client from '../src/index.js';
import * as server from '../src/opaque.js';

vi.mock(import('@serenity-kit/opaque'), async (original) => {
  const lib = await original();
  return { ...lib, server: { ...lib.server, createSetup: vi.fn(lib.server.createSetup) } };
});

const password = 'correct horse battery staple';
const identity = { email: 'álîce@example.com', serverName: 'a.example' };
const userId = 'u_alice';
const setup = await server.createServerSetup();

async function registration() {
  const start = await client.clientStartRegistration(password);
  const request = start.message;
  const response = await server.serverRegistrationResponse({ setup, userId, request });
  return { password, state: start.state, response };
}

const registrationIdentity = { ...identity, email: identity.email.toUpperCase() };
const record = await client.clientFinishRegistration({
  ...(await registration()),
  identity: registrationIdentity,
});

async function startLogin(
  record: string | null,
  clientIdentity = identity,
  serverIdentity = { ...clientIdentity, userId },
  loginPassword = password,
) {
  const start = await client.clientStartLogin(loginPassword);
  const request = start.message;
  const reply = await server.serverStartLogin({ setup, record, request, identity: serverIdentity });
  const response = reply.message;
  const params = {
    password: loginPassword,
    state: start.state,
    response,
    identity: clientIdentity,
  };
  return { reply, params };
}

describe('OPAQUE login identity', () => {
  it('canonicalizes with NFKC, trimming and lowercasing, and refuses an empty email', () => {
    expect(client.canonicalEmail('  A\u0301LI\u0302CE＠ＥＸＡＭＰＬＥ.COM  ')).toBe(identity.email);
    expect(() => client.canonicalEmail('\t\u00a0 ')).toThrow(server.OpaqueError);
  });

  it('requires the purpose-specific identity and keeps the login userId server-side', () => {
    expectTypeOf<{ serverName: string }>().not.toExtend<client.OpaqueIdentity>();
    type LoginIdentity = typeof identity;
    type InvalidEscrow = LoginIdentity & { purpose: 'escrow' };
    type ServerIdentity = LoginIdentity & { userId: string };
    expectTypeOf<InvalidEscrow>().not.toExtend<client.OpaqueIdentity>();
    expectTypeOf<ServerIdentity>().not.toExtend<client.OpaqueIdentity>();
    expectTypeOf<LoginIdentity>().toExtend<client.OpaqueIdentity>();
    expectTypeOf<typeof identity>().not.toExtend<
      Parameters<typeof server.serverStartLogin>[0]['identity']
    >();
  });

  it('registers without a client userId and logs in with independently canonicalized emails', async () => {
    const { reply, params } = await startLogin(
      record,
      { ...identity, email: `  ${identity.email.toUpperCase().normalize('NFD')} \t` },
      { ...identity, email: identity.email.normalize('NFD'), userId },
    );
    const finish = await client.clientFinishLogin(params);
    const key = await server.serverFinishLogin({
      state: reply.state,
      finishRequest: finish.finishRequest,
      identity: registrationIdentity,
    });
    expect(key).toEqual(finish.sessionKey);
  });

  it.each([
    { ...identity, email: 'bob@example.com' },
    { ...identity, serverName: 'b.example' },
  ])('rejects a record for a different email or server ($email, $serverName)', async (other) => {
    const both = await startLogin(record, other);
    await expect(client.clientFinishLogin(both.params)).rejects.toThrow('login failed');
    const serverOnly = await startLogin(record, identity, { ...other, userId });
    await expect(client.clientFinishLogin(serverOnly.params)).rejects.toThrow('login failed');
  });

  it('rejects the old userId transcript and interoperates with the specified login identity', async () => {
    const reg = await registration();
    const args = {
      password,
      clientRegistrationState: reg.state,
      registrationResponse: reg.response,
      keyStretching: server.OPAQUE_KEY_STRETCHING,
    };
    const rawRegistration = (clientId: string) =>
      lib.client.finishRegistration({
        ...args,
        identifiers: { client: clientId, server: identity.serverName },
      }).registrationRecord;
    const legacy = await startLogin(rawRegistration(userId));
    const current = await startLogin(rawRegistration(`login:${identity.email}`));
    await expect(client.clientFinishLogin(legacy.params)).rejects.toThrow('login failed');
    await expect(client.clientFinishLogin(current.params)).resolves.toHaveProperty('sessionKey');
  });

  it.each([
    ['login', userId],
    ['escrow', `escrow:${userId}`],
  ] as const)('derives the %s OPRF key from the credential identifier %s', async (purpose, id) => {
    const { message: request } = await client.clientStartRegistration(password);
    const { registrationResponse } = lib.server.createRegistrationResponse({
      ...{ serverSetup: setup, userIdentifier: id, registrationRequest: request },
    });
    const reply = server.serverRegistrationResponse({ setup, userId, purpose, request });
    await expect(reply).resolves.toBe(registrationResponse);
  });

  it('interoperates with the specified escrow identity and refuses an empty userId', async () => {
    const { serverName } = identity;
    const escrow = { purpose: 'escrow', userId, serverName } as const;
    const start = await client.clientStartRegistration(password);
    const request = start.message;
    const { registrationRecord } = lib.client.finishRegistration({
      ...{ password, clientRegistrationState: start.state },
      registrationResponse: await server.serverRegistrationResponse({ setup, ...escrow, request }),
      identifiers: { client: `escrow:${userId}`, server: serverName },
      keyStretching: server.OPAQUE_KEY_STRETCHING,
    });
    const login = await client.clientStartLogin(password);
    const begin = { setup, record: registrationRecord, request: login.message };
    const { message: response } = await server.serverStartLogin({ ...begin, identity: escrow });
    const params = { password, state: login.state, response, identity: escrow };
    await expect(client.clientFinishLogin(params)).resolves.toHaveProperty('sessionKey');
    const nobody = { ...escrow, userId: '' };
    await expect(server.serverStartLogin({ ...begin, identity: nobody })).rejects.toThrow('userId');
  });

  it('reports server setup failure with its cause', async () => {
    const cause = new Error('setup failure');
    vi.mocked(lib.server.createSetup).mockImplementationOnce(() => {
      throw cause;
    });
    const error = { name: 'OpaqueError', message: 'server setup failed', cause };
    await expect(server.createServerSetup()).rejects.toMatchObject(error);
  });

  it('gives an unknown account the same reply shape and failure as a wrong password', async () => {
    const wrong = await startLogin(record, identity, { ...identity, userId }, 'wrong password');
    const unknown = await startLogin(null, identity, { ...identity, userId: 'u_unknown' });
    expect(Object.keys(unknown.reply).sort()).toEqual(Object.keys(wrong.reply).sort());
    expect(unknown.reply.message).toHaveLength(wrong.reply.message.length);
    const error = { name: 'OpaqueError', message: 'login failed' };
    for (const { params } of [wrong, unknown])
      await expect(client.clientFinishLogin(params)).rejects.toMatchObject(error);
  });

  it('refuses an empty canonical email at each step that binds the transcript', async () => {
    const empty = { ...identity, email: ' \t\u00a0 ' };
    const { params } = await startLogin(record);
    const start = await client.clientStartLogin(password);
    await expect(
      client.clientFinishRegistration({ ...(await registration()), identity: empty }),
    ).rejects.toThrow('email is empty');
    await expect(client.clientFinishLogin({ ...params, identity: empty })).rejects.toThrow(
      'email is empty',
    );
    const serverIdentity = { ...empty, userId };
    const request = start.message;
    await expect(
      server.serverStartLogin({ setup, record, request, identity: serverIdentity }),
    ).rejects.toThrow('email is empty');
    await expect(
      server.serverFinishLogin({ state: '', finishRequest: '', identity: empty }),
    ).rejects.toThrow('email is empty');
  });
});
