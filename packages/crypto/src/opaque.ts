import * as opaque from '@serenity-kit/opaque';
import { fromBase64url } from './dpop.js';

// crypto-spec § Primitives: OPAQUE KSF is Argon2id m = 19456 KiB, t = 2, p = 1.
export const OPAQUE_KEY_STRETCHING = {
  'argon2id-custom': { memory: 19456, iterations: 2, parallelism: 1 },
} as const;

export class OpaqueError extends Error {
  override readonly name = 'OpaqueError';
}

// Bound into the registration record: a record only verifies for this user, purpose and server.
export type OpaquePurpose = 'login' | 'escrow';
export type OpaqueIdentity = { userId: string; serverName: string; purpose?: OpaquePurpose };
export type OpaqueStep = { state: string; message: string };
export interface ClientFinish {
  password: string;
  state: string;
  response: string;
  identity: OpaqueIdentity;
}

// crypto-spec § Escrow: escrow uses its own credential identifier, so its own OPRF key.
function credentialId(userId: string, purpose: OpaquePurpose = 'login'): string {
  if (!userId) throw new OpaqueError('userId and serverName are required');
  if (userId.includes(':')) throw new OpaqueError('userId must not contain ":"');
  return purpose === 'login' ? userId : `escrow:${userId}`;
}

function identifiers(id: OpaqueIdentity): { client: string; server: string } {
  if (!id.serverName) throw new OpaqueError('userId and serverName are required');
  return { client: credentialId(id.userId, id.purpose), server: id.serverName };
}

// The same password typed on two platforms may differ in Unicode composition.
function normalise(password: string): string {
  if (password === '') throw new OpaqueError('password is empty');
  return password.normalize('NFKC');
}

function keyBytes(sessionKey: string): Uint8Array {
  const bytes = fromBase64url(sessionKey);
  if (bytes === undefined) throw new OpaqueError('malformed session key');
  return bytes;
}

async function run<T>(step: string, fn: () => T): Promise<T> {
  await opaque.ready;
  try {
    return fn();
  } catch (cause) {
    if (cause instanceof OpaqueError) throw cause;
    throw new OpaqueError(`${step} failed`, { cause });
  }
}

export function createServerSetup(): Promise<string> {
  return run('server setup', () => opaque.server.createSetup());
}

export function clientStartRegistration(password: string): Promise<OpaqueStep> {
  return run('client registration start', () => {
    const r = opaque.client.startRegistration({ password: normalise(password) });
    return { state: r.clientRegistrationState, message: r.registrationRequest };
  });
}

export function serverRegistrationResponse(p: {
  setup: string;
  userId: string;
  purpose?: OpaquePurpose;
  request: string;
}): Promise<string> {
  return run('server registration response', () => {
    const r = opaque.server.createRegistrationResponse({
      serverSetup: p.setup,
      userIdentifier: credentialId(p.userId, p.purpose),
      registrationRequest: p.request,
    });
    return r.registrationResponse;
  });
}

// Returns the registration record. INVARIANT #11: export_key is dropped, never returned.
export function clientFinishRegistration(p: ClientFinish): Promise<string> {
  return run('client registration finish', () => {
    const r = opaque.client.finishRegistration({
      password: normalise(p.password),
      clientRegistrationState: p.state,
      registrationResponse: p.response,
      identifiers: identifiers(p.identity),
      keyStretching: OPAQUE_KEY_STRETCHING,
    });
    return r.registrationRecord;
  });
}

export function clientStartLogin(password: string): Promise<OpaqueStep> {
  return run('client login start', () => {
    const r = opaque.client.startLogin({ password: normalise(password) });
    return { state: r.clientLoginState, message: r.startLoginRequest };
  });
}

// record = null for an unknown account: the reply is a fake that does not reveal it.
export function serverStartLogin(p: {
  setup: string;
  record: string | null;
  request: string;
  identity: OpaqueIdentity;
}): Promise<OpaqueStep> {
  return run('server login start', () => {
    const r = opaque.server.startLogin({
      serverSetup: p.setup,
      registrationRecord: p.record,
      startLoginRequest: p.request,
      userIdentifier: credentialId(p.identity.userId, p.identity.purpose),
      identifiers: identifiers(p.identity),
    });
    return { state: r.serverLoginState, message: r.loginResponse };
  });
}

// INVARIANT #11: export_key is dropped, never returned.
export function clientFinishLogin(
  p: ClientFinish,
): Promise<{ finishRequest: string; sessionKey: Uint8Array }> {
  return run('client login finish', () => {
    const r = opaque.client.finishLogin({
      password: normalise(p.password),
      clientLoginState: p.state,
      loginResponse: p.response,
      identifiers: identifiers(p.identity),
      keyStretching: OPAQUE_KEY_STRETCHING,
    });
    if (r === undefined) throw new OpaqueError('login failed');
    return { finishRequest: r.finishLoginRequest, sessionKey: keyBytes(r.sessionKey) };
  });
}

export function serverFinishLogin(p: {
  state: string;
  finishRequest: string;
  identity: OpaqueIdentity;
}): Promise<Uint8Array> {
  return run('server login finish', () => {
    const r = opaque.server.finishLogin({
      serverLoginState: p.state,
      finishLoginRequest: p.finishRequest,
      identifiers: identifiers(p.identity),
    });
    return keyBytes(r.sessionKey);
  });
}
