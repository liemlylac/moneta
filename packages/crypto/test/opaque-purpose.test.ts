import { describe, expect, it } from 'vitest';
import * as o from '../src/opaque.js';

const USER = { userId: 'u_abc234', serverName: 'a.example' };
const LOGIN = { email: 'alice@example.com', serverName: USER.serverName };
const identityFor = (purpose: o.OpaquePurpose): o.OpaqueIdentity =>
  purpose === 'escrow' ? { ...USER, purpose } : { ...LOGIN, purpose };
const PW = 'same password for both';

async function register(setup: string, purpose: o.OpaquePurpose): Promise<string> {
  const start = await o.clientStartRegistration(PW);
  const response = await o.serverRegistrationResponse({
    setup,
    userId: USER.userId,
    purpose,
    request: start.message,
  });
  return o.clientFinishRegistration({
    password: PW,
    state: start.state,
    response,
    identity: identityFor(purpose),
  });
}

async function login(setup: string, record: string, purpose: o.OpaquePurpose): Promise<Uint8Array> {
  const identity = identityFor(purpose);
  const c = await o.clientStartLogin(PW);
  const s = await o.serverStartLogin({
    setup,
    record,
    request: c.message,
    identity: { ...identity, userId: USER.userId },
  });
  const f = await o.clientFinishLogin({
    password: PW,
    state: c.state,
    response: s.message,
    identity,
  });
  const serverKey = await o.serverFinishLogin({
    state: s.state,
    finishRequest: f.finishRequest,
    identity,
  });
  expect(serverKey).toEqual(f.sessionKey);
  return f.sessionKey;
}

describe('OPAQUE purpose', () => {
  it('logs in to each registration with its own purpose', async () => {
    const setup = await o.createServerSetup();
    await expect(login(setup, await register(setup, 'escrow'), 'escrow')).resolves.toHaveLength(64);
    await expect(login(setup, await register(setup, 'login'), 'login')).resolves.toHaveLength(64);
  });

  it('never accepts a login record for escrow or the reverse', async () => {
    const setup = await o.createServerSetup();
    const loginRecord = await register(setup, 'login');
    const escrowRecord = await register(setup, 'escrow');
    await expect(login(setup, loginRecord, 'escrow')).rejects.toThrow(o.OpaqueError);
    await expect(login(setup, escrowRecord, 'login')).rejects.toThrow(o.OpaqueError);
  });

  it('defaults to login and rejects a user id containing ":"', async () => {
    const setup = await o.createServerSetup();
    const start = await o.clientStartRegistration(PW);
    const response = await o.serverRegistrationResponse({
      setup,
      userId: USER.userId,
      request: start.message,
    });
    const record = await o.clientFinishRegistration({
      password: PW,
      state: start.state,
      response,
      identity: LOGIN,
    });
    await expect(login(setup, record, 'login')).resolves.toHaveLength(64);
    await expect(
      o.serverRegistrationResponse({ setup, userId: 'escrow:u_abc', request: start.message }),
    ).rejects.toThrow(o.OpaqueError);
  });
});
