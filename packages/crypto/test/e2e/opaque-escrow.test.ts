import { describe, expect, it } from 'vitest';
import * as o from '../../src/opaque.js';

describe('e2e: login and escrow OPAQUE registrations of one user stay apart', () => {
  it('registers both, opens each, and their session keys differ', async () => {
    const setup = await o.createServerSetup();
    const user = { userId: 'u_alice2', serverName: 'a.example' };
    const loginIdentity = { email: 'alice@example.com', serverName: user.serverName };
    const identityFor = (purpose: o.OpaquePurpose): o.OpaqueIdentity =>
      purpose === 'escrow' ? { ...user, purpose } : { ...loginIdentity, purpose };
    const records = new Map<o.OpaquePurpose, string>();
    for (const [purpose, password] of [
      ['login', 'login pass 1'],
      ['escrow', 'escrow pass 2'],
    ] as const) {
      const start = await o.clientStartRegistration(password);
      const response = await o.serverRegistrationResponse({
        setup,
        userId: user.userId,
        purpose,
        request: start.message,
      });
      const identity = identityFor(purpose);
      records.set(
        purpose,
        await o.clientFinishRegistration({ password, state: start.state, response, identity }),
      );
    }
    const keys: Uint8Array[] = [];
    for (const [purpose, password] of [
      ['login', 'login pass 1'],
      ['escrow', 'escrow pass 2'],
    ] as const) {
      const identity = identityFor(purpose);
      const c = await o.clientStartLogin(password);
      const s = await o.serverStartLogin({
        setup,
        record: records.get(purpose) ?? null,
        request: c.message,
        identity: { ...identity, userId: user.userId },
      });
      const f = await o.clientFinishLogin({
        password,
        state: c.state,
        response: s.message,
        identity,
      });
      expect(
        await o.serverFinishLogin({ state: s.state, finishRequest: f.finishRequest, identity }),
      ).toEqual(f.sessionKey);
      keys.push(f.sessionKey);
    }
    expect(keys[0]).not.toEqual(keys[1]);
    // The escrow password does not open the login record.
    const identity = loginIdentity;
    const c = await o.clientStartLogin('escrow pass 2');
    const s = await o.serverStartLogin({
      setup,
      record: records.get('login') ?? null,
      request: c.message,
      identity: { ...identity, userId: user.userId },
    });
    await expect(
      o.clientFinishLogin({
        password: 'escrow pass 2',
        state: c.state,
        response: s.message,
        identity,
      }),
    ).rejects.toThrow(o.OpaqueError);
  });
});
