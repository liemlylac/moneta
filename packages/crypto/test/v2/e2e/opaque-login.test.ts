import { describe, expect, it } from 'vitest';
import * as o from '../../../src/v2/opaque.js';

describe('e2e: OPAQUE register and login', () => {
  it('register → login: equal session keys on both sides; a wrong password fails', async () => {
    const identity = { userId: '0193b0a0-0000-7000-8000-00000000000a', serverName: 'a.example' };
    const password = 'hunter2 but longer';
    const setup = await o.createServerSetup();
    const reg = await o.clientStartRegistration(password);
    const req = { setup, userId: identity.userId, request: reg.message };
    const response = await o.serverRegistrationResponse(req);
    const record = await o.clientFinishRegistration({
      password,
      state: reg.state,
      response,
      identity,
    });

    async function login(pw: string) {
      const c = await o.clientStartLogin(pw);
      const s = await o.serverStartLogin({ setup, record, request: c.message, identity });
      const f = await o.clientFinishLogin({
        password: pw,
        state: c.state,
        response: s.message,
        identity,
      });
      const finish = { state: s.state, finishRequest: f.finishRequest, identity };
      return { clientKey: f.sessionKey, serverKey: await o.serverFinishLogin(finish) };
    }
    const { clientKey, serverKey } = await login(password);
    expect(clientKey).toEqual(serverKey);
    await expect(login('hunter3 but longer')).rejects.toThrow(o.OpaqueError);
  });
});
