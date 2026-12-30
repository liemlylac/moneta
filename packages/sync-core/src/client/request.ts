import { createDpopProof, jwkThumbprint, type DeviceKeyStore } from '@moneta/crypto';
import {
  API_PREFIX,
  DeviceLimitError,
  ENDPOINTS,
  ErrorBody,
  pushRequestFor,
  Session,
  type Endpoint,
} from '@moneta/protocol';
import { fromBase64url, toBase64url } from '@moneta/schema';
import { z } from 'zod';

export interface HttpRequest {
  method: Endpoint['method'];
  url: string;
  headers: Record<string, string>;
  body?: string;
  redirect: 'error';
  credentials: 'omit';
}

export interface HttpResponse {
  status: number;
  url?: string;
  redirected?: boolean;
  headers: { get(name: string): string | null };
  body: AsyncIterable<Uint8Array> | null;
}

/** The adapter owns network timeouts and must honour `redirect` and `credentials`. */
export type HttpSend = (request: HttpRequest) => Promise<HttpResponse>;

export const StoredSession = z.object({ session: Session, expiresAt: z.number() });
export type StoredSession = z.infer<typeof StoredSession>;

export type RequestFailure =
  | ('invalid_request' | 'no_session' | 'transport' | 'redirect' | 'invalid_response')
  | ('server' | 'session_rejected' | 'session_not_saved');

interface ErrorDetails {
  status?: number;
  code?: string;
  retryable?: boolean;
  retryAfterSeconds?: number;
  deviceLimit?: DeviceLimitError['error']['details'] | undefined;
}

export class RequestError extends Error {
  override readonly name = 'RequestError';

  constructor(
    readonly endpointId: string,
    readonly failure: RequestFailure,
    readonly details: ErrorDetails = {},
  ) {
    super(`${endpointId}: ${failure}`);
  }
}

export interface RequestClientOptions {
  /** The verified `apiBase` of discovery. */
  apiBase: string;
  keys: DeviceKeyStore;
  send: HttpSend;
  session?: StoredSession;
  saveSession: (session: StoredSession | null) => Promise<void>;
  now?: () => number;
  maxResponseBytes?: number;
}

export interface CallInput {
  params?: unknown;
  query?: unknown;
  body?: unknown;
}

// client-api.md: these rows are "DPoP proof only", or a proof plus the refresh token.
export const PROOF_ONLY: ReadonlySet<string> = new Set([
  ...['auth.registerStart', 'auth.registerFinish', 'auth.verifyEmail'],
  ...['auth.loginStart', 'auth.loginFinish', 'auth.refresh'],
  ...['auth.resetStart', 'auth.resetFinish', 'sso.native', 'sso.exchange'],
]);
// Browser navigations, and the rotation that only the client itself may start.
const NOT_CALLABLE = new Set(['sso.start', 'sso.callback', 'sso.callbackForm', 'auth.refresh']);
const PUSH = new Set(['sync.push', 'messages.push']);

// A full pull page of 500 maximal records is about 45 MiB.
const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
const EXPIRY_MARGIN_MS = 30_000;
const NONCE = /^[\x21\x23-\x5b\x5d-\x7e]{1,512}$/;
const MAX_CODE_LENGTH = 64;

const Claims = z.object({ cnf: z.object({ jkt: z.string() }) });

function apiRoot(apiBase: string): string {
  const url = new URL(apiBase);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new Error('apiBase must be a plain https URL');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}${API_PREFIX}`;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function boundKey(accessToken: string): string | undefined {
  const bytes = fromBase64url(accessToken.split('.')[1] ?? '');
  if (!bytes) return undefined;
  return Claims.safeParse(parseJson(new TextDecoder().decode(bytes))).data?.cnf.jkt;
}

/** `null` when the body is over the limit or is not UTF-8. */
async function readText(body: HttpResponse['body'], limit: number): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function serverError(id: string, response: HttpResponse, json: unknown): RequestError {
  const { status } = response;
  const error = ErrorBody.safeParse(json).data?.error;
  if (!error || status < 400 || error.code.length > MAX_CODE_LENGTH)
    return new RequestError(id, 'invalid_response', { status });
  const { code, retryable } = error;
  const after = response.headers.get('retry-after') ?? '';
  return new RequestError(id, 'server', {
    ...{ status, code, retryable },
    ...(/^\d{1,9}$/.test(after) ? { retryAfterSeconds: Number(after) } : {}),
    deviceLimit: status === 409 ? DeviceLimitError.safeParse(json).data?.error.details : undefined,
  });
}

const rejectsCredentials = (error: unknown) =>
  error instanceof RequestError &&
  error.details.status === 401 &&
  error.details.code === 'unauthorized';

// A 200 means the server may already have rotated the token, so it is never sent again.
const endsSession = (error: unknown) =>
  rejectsCredentials(error) || (error instanceof RequestError && error.details.status === 200);

function buildRequest(root: string, endpoint: Endpoint, input: CallInput) {
  const refuse = () => new RequestError(endpoint.id, 'invalid_request');
  const check = (schema: z.ZodType | undefined, value: unknown): unknown => {
    if (!schema) {
      if (value !== undefined) throw refuse();
      return undefined;
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw refuse();
    return parsed.data;
  };
  const params = (check(endpoint.params, input.params) ?? {}) as Record<string, string>;
  const path = endpoint.path.replace(/\{(\w+)\}/g, (_, name: string) =>
    encodeURIComponent(params[name] ?? ''),
  );
  const url = new URL(`${root}${path}`);
  const query = check(endpoint.query, endpoint.query ? (input.query ?? {}) : input.query) ?? {};
  for (const [name, value] of Object.entries(query as Record<string, number | string | undefined>))
    if (value !== undefined) url.searchParams.set(name, String(value));
  const schema = PUSH.has(endpoint.id) ? pushRequestFor(params.spaceId ?? '') : endpoint.body;
  const body = check(schema, input.body);
  return { url: url.href, ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
}

export function createRequestClient(options: RequestClientOptions) {
  const { keys, send, saveSession } = options;
  const root = apiRoot(options.apiBase);
  const now = options.now ?? Date.now;
  const limit = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;
  let current = options.session ? StoredSession.parse(options.session) : null;
  // One client serves one account.
  let userId = current?.session.userId;
  let nonce: string | undefined;
  let rejectedToken: string | undefined;
  let unsaved = false;
  let writes = Promise.resolve();
  let refreshing: Promise<void> | undefined;

  function persist(endpointId: string): Promise<void> {
    const write = async () => {
      const value = current;
      await saveSession(value);
      if (value === current) unsaved = false;
    };
    writes = writes.then(write, write);
    return writes.catch(() => {
      throw new RequestError(endpointId, 'session_not_saved');
    });
  }

  function replaceSession(next: StoredSession | null, endpointId: string): Promise<void> {
    current = next;
    userId ??= next?.session.userId;
    unsaved = true;
    return persist(endpointId);
  }

  async function accept(value: unknown, endpointId: string): Promise<StoredSession> {
    const parsed = Session.safeParse(value);
    const thumbprint = toBase64url(jwkThumbprint(await keys.publicKey()));
    const session = parsed.data;
    if (
      !session ||
      boundKey(session.accessToken) !== thumbprint ||
      (userId !== undefined && session.userId !== userId)
    )
      throw new RequestError(endpointId, 'session_rejected', { status: 200 });
    return { session, expiresAt: now() + session.expiresIn * 1000 };
  }

  async function exchange(
    endpoint: Endpoint,
    request: { url: string; body?: string },
    accessToken: string | undefined,
  ): Promise<unknown> {
    const { id, method, auth } = endpoint;
    for (let challenged = false; ; challenged = true) {
      const headers: Record<string, string> = { accept: 'application/json' };
      if (request.body !== undefined) headers['content-type'] = 'application/json';
      if (accessToken !== undefined) headers.authorization = `DPoP ${accessToken}`;
      if (auth === 'dpop') {
        headers.dpop = await createDpopProof(
          keys,
          {
            htm: method,
            htu: request.url,
            ...(nonce === undefined ? {} : { nonce }),
            ...(accessToken === undefined ? {} : { accessToken }),
          },
          new Date(now()),
        );
      }
      let response: HttpResponse;
      try {
        response = await send({
          ...request,
          method,
          headers,
          redirect: 'error',
          credentials: 'omit',
        });
      } catch {
        throw new RequestError(id, 'transport', { retryable: true });
      }
      const { status } = response;
      const moved =
        response.url !== undefined && response.url !== '' && response.url !== request.url;
      if (response.redirected || moved || (status >= 300 && status < 400))
        throw new RequestError(id, 'redirect', { status });
      const offered = response.headers.get('dpop-nonce') ?? '';
      const fresh = NONCE.test(offered) ? offered : undefined;
      nonce = fresh ?? nonce;

      let text: string | null;
      try {
        text = await readText(response.body, limit);
      } catch {
        throw new RequestError(id, 'transport', { status, retryable: true });
      }
      const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
      const json = text !== null && type === 'application/json' ? parseJson(text) : undefined;
      if (status === 200) {
        const parsed = endpoint.response.safeParse(json);
        if (json === undefined || !parsed.success)
          throw new RequestError(id, 'invalid_response', { status });
        return parsed.data;
      }
      const error = serverError(id, response, json);
      const challenge = status === 401 && error.details.code === 'use_dpop_nonce';
      if (!challenge || challenged || auth !== 'dpop' || fresh === undefined) throw error;
    }
  }

  async function rotate(used: StoredSession): Promise<void> {
    const endpoint = ENDPOINTS.find(({ id }) => id === 'auth.refresh') as Endpoint;
    let next: StoredSession;
    try {
      const body = { refreshToken: used.session.refreshToken };
      const request = buildRequest(root, endpoint, { body });
      next = await accept(await exchange(endpoint, request, undefined), endpoint.id);
    } catch (error) {
      if (current === used && endsSession(error)) await replaceSession(null, endpoint.id);
      throw error;
    }
    // A login or logout made meanwhile wins over this answer.
    if (current === used) await replaceSession(next, endpoint.id);
  }

  const isStale = ({ session, expiresAt }: StoredSession) =>
    session.accessToken === rejectedToken || now() >= expiresAt - EXPIRY_MARGIN_MS;

  async function accessTokenFor(endpointId: string): Promise<string> {
    if (unsaved) await persist(endpointId);
    if (current && (refreshing || isStale(current))) {
      refreshing ??= rotate(current).finally(() => {
        refreshing = undefined;
      });
      await refreshing;
    }
    if (!current) throw new RequestError(endpointId, 'no_session');
    return current.session.accessToken;
  }

  async function call<E extends Endpoint>(
    endpoint: E,
    input: CallInput = {},
  ): Promise<z.output<E['response']>> {
    type Output = z.output<E['response']>;
    const { id, method, auth } = endpoint;
    if (!ENDPOINTS.includes(endpoint) || NOT_CALLABLE.has(id))
      throw new RequestError(id, 'invalid_request');
    const request = buildRequest(root, endpoint, input);
    if (auth === 'none' || PROOF_ONLY.has(id))
      return (await exchange(endpoint, request, undefined)) as Output;

    const token = await accessTokenFor(id);
    try {
      return (await exchange(endpoint, request, token)) as Output;
    } catch (error) {
      if (!rejectsCredentials(error)) throw error;
      if (current?.session.accessToken === token) rejectedToken = token;
      // Only a read is repeated: a 401 on a write may follow a consumed flow.
      if (method !== 'GET') throw error;
      return (await exchange(endpoint, request, await accessTokenFor(id))) as Output;
    }
  }

  /** Takes the session of a login or registration answer; `null` ends the session. */
  async function adoptSession(session: Session | null, assertFresh?: () => void): Promise<void> {
    const next = session === null ? null : await accept(session, 'adoptSession');
    // Nothing may await between this check and the replacement.
    assertFresh?.();
    await replaceSession(next, 'adoptSession');
  }

  return { call, adoptSession };
}
