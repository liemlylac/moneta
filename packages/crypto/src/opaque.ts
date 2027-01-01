import { fromBase64url } from './dpop.js';

// crypto-spec § Primitives: OPAQUE KSF is Argon2id m = 19456 KiB, t = 2, p = 1.
export const OPAQUE_KEY_STRETCHING = {
  'argon2id-custom': { memory: 19456, iterations: 2, parallelism: 1 },
} as const;

export class OpaqueError extends Error {
  override readonly name = 'OpaqueError';
}

export type OpaquePurpose = 'login' | 'escrow';
type LoginIdentity = { purpose?: 'login'; email: string; serverName: string };
type EscrowIdentity = { purpose: 'escrow'; userId: string; serverName: string };
type TranscriptIdentity = LoginIdentity | EscrowIdentity;
export type OpaqueIdentity = (LoginIdentity & { userId?: never }) | EscrowIdentity;
type ServerIdentity = (LoginIdentity & { userId: string }) | EscrowIdentity;
export type OpaqueStep = { state: string; message: string };
export interface ClientFinish {
  password: string;
  state: string;
  response: string;
  identity: OpaqueIdentity;
}

// crypto-spec § Escrow: escrow uses its own credential identifier, so its own OPRF key.
function credentialId(userId: string, purpose: OpaquePurpose = 'login'): string {
  if (!userId) throw new OpaqueError('userId is required');
  if (userId.includes(':')) throw new OpaqueError('userId must not contain ":"');
  return purpose === 'login' ? userId : `escrow:${userId}`;
}

export function canonicalEmail(email: string): string {
  const canonical = email.normalize('NFKC').trim().toLowerCase();
  if (!canonical) throw new OpaqueError('email is empty');
  return canonical;
}

function identifiers(id: TranscriptIdentity): { client: string; server: string } {
  if (!id.serverName) throw new OpaqueError('serverName is required');
  const client =
    id.purpose === 'escrow'
      ? credentialId(id.userId, id.purpose)
      : `login:${canonicalEmail(id.email)}`;
  return { client, server: id.serverName };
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

async function run<T>(
  step: string,
  fn: (opaque: typeof import('@serenity-kit/opaque')) => T,
): Promise<T> {
  // The library compiles its WASM on import.
  const opaque = await import('@serenity-kit/opaque');
  await opaque.ready;
  try {
    return fn(opaque);
  } catch (cause) {
    if (cause instanceof OpaqueError) throw cause;
    throw new OpaqueError(`${step} failed`, { cause });
  }
}

export function createServerSetup(): Promise<string> {
  return run('server setup', (opaque) => opaque.server.createSetup());
}

export function validateServerSetup(setup: string): Promise<void> {
  return run('server setup validation', (opaque) => {
    opaque.server.getPublicKey(setup);
  });
}

export function clientStartRegistration(password: string): Promise<OpaqueStep> {
  return run('client registration start', (opaque) => {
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
  return run('server registration response', (opaque) => {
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
  return run('client registration finish', (opaque) => {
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
  return run('client login start', (opaque) => {
    const r = opaque.client.startLogin({ password: normalise(password) });
    return { state: r.clientLoginState, message: r.startLoginRequest };
  });
}

// record = null for an unknown account: the reply is a fake that does not reveal it.
export function serverStartLogin(p: {
  setup: string;
  record: string | null;
  request: string;
  identity: ServerIdentity;
}): Promise<OpaqueStep> {
  return run('server login start', (opaque) => {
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
  return run('client login finish', (opaque) => {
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
  identity: TranscriptIdentity;
}): Promise<Uint8Array> {
  return run('server login finish', (opaque) => {
    const r = opaque.server.finishLogin({
      serverLoginState: p.state,
      finishLoginRequest: p.finishRequest,
      identifiers: identifiers(p.identity),
    });
    return keyBytes(r.sessionKey);
  });
}
