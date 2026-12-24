import { describe, expect, it } from 'vitest';
import * as e from '../../src/escrow.js';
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

describe('e2e: the pepper reaches the client only sealed in the escrow OPAQUE session', () => {
  it('sets up, restores on a fresh device and changes the password', async () => {
    const setup = await o.createServerSetup();
    const owner = { userId: 'u_alice3', serverName: 'a.example' };
    const identity = { ...owner, purpose: 'escrow' as const };
    const entropy = crypto.getRandomValues(new Uint8Array(16));

    // Server side: one escrow pair is a registration record and its pepper.
    async function register(password: string) {
      const start = await o.clientStartRegistration(password);
      const response = await o.serverRegistrationResponse({
        setup,
        userId: owner.userId,
        purpose: 'escrow',
        request: start.message,
      });
      const finish = { password, state: start.state, response, identity };
      return { record: await o.clientFinishRegistration(finish), pepper: e.generatePepper() };
    }

    // Both sides of one escrow check; the client gets nothing but sealed_pepper.
    async function check(password: string, pair: Awaited<ReturnType<typeof register>>) {
      const c = await o.clientStartLogin(password);
      const hello = { setup, record: pair.record, request: c.message, identity };
      const s = await o.serverStartLogin(hello);
      const reply = { password, state: c.state, response: s.message, identity };
      const f = await o.clientFinishLogin(reply);
      const { finishRequest } = f;
      const serverKey = await o.serverFinishLogin({ state: s.state, finishRequest, identity });
      const sealed = e.sealPepper(serverKey, pair.pepper, owner);
      return e.openSealedPepper(f.sessionKey, sealed, owner);
    }

    const first = await register('escrow pass 1');
    const opened = await check('escrow pass 1', first);
    expect(opened).toEqual(first.pepper);
    const escrow = await e.createEscrow('escrow pass 1', entropy, owner, opened);

    // A fresh device holds only the password and the cloud record.
    const pepper = await check('escrow pass 1', first);
    expect(await e.restoreEscrow('escrow pass 1', pepper, escrow.record, owner)).toEqual(entropy);
    await expect(check('wrong password', first)).rejects.toThrow(o.OpaqueError);

    const second = await register('escrow pass 2');
    const fresh = await check('escrow pass 2', second);
    expect(fresh).not.toEqual(pepper);
    const current = { pepper, record: escrow.record };
    const next = await e.changeEscrowPassword(
      'escrow pass 1',
      'escrow pass 2',
      current,
      owner,
      fresh,
    );
    const again = await check('escrow pass 2', second);
    expect(await e.restoreEscrow('escrow pass 2', again, next.record, owner)).toEqual(entropy);
    await expect(e.restoreEscrow('escrow pass 2', pepper, next.record, owner)).rejects.toThrow(
      e.EscrowError,
    );
  }, 60_000);
});
