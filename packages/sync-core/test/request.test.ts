import { readFileSync } from 'node:fs';
import { MemoryKeyStore, publicKeyFromJwk, verifyEs256, type PublicKeyJwk } from '@moneta/crypto';
import { ENDPOINTS, type Endpoint } from '@moneta/protocol';
import { fromBase64url, toBase64url } from '@moneta/schema';
import { beforeEach, describe, expect, it } from 'vitest';
import * as client from '../src/client/request.js';
import type { HttpRequest, HttpResponse, StoredSession } from '../src/client/request.js';

const ROOT = 'https://api.example.com/base/_moneta/client/v1';
const SPACE = '01890a5d-ac96-774b-bcce-b30200000001';
const NOW = 1_800_000_000_000;
const utf8 = (value: string) => new TextEncoder().encode(value);
const b64 = (value: unknown) => toBase64url(utf8(JSON.stringify(value)));
const unb64 = (part = '') =>
  JSON.parse(new TextDecoder().decode(fromBase64url(part))) as Record<string, unknown>;
const hash = async (value: string) =>
  toBase64url(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(value))));
const zero = (length: number) => toBase64url(new Uint8Array(length));
const at = (id: string) => ENDPOINTS.find((e) => e.id === id) as Endpoint;
const list = at('devices.list');
const logout = at('auth.logout');
const login = at('auth.loginFinish');
const reset = at('auth.resetRequest');
const loginBody = { flowId: 'f', loginFinish: zero(64) };
const email = { email: 'a@b.c' };

let keys: MemoryKeyStore;
let jkt: string;
let sent: HttpRequest[];
let saved: (StoredSession | null)[];
type Answer = HttpResponse | ((request: HttpRequest) => HttpResponse | Promise<HttpResponse>);
let answers: Answer[];

const token = (name: string, key = jkt) => `${b64({ name })}.${b64({ cnf: { jkt: key } })}.sig`;
const session = (name = 'a', extra: object = {}) => ({
  ...{ userId: 'u_alice', accessToken: token(name), refreshToken: `refresh-${name}` },
  ...{ expiresIn: 600, provisional: false, ...extra },
});
const stored = (expiresAt = NOW + 600_000): StoredSession => ({ session: session(), expiresAt });
const expired = () => stored(NOW + 30_000);

async function* chunks(...parts: Uint8Array[]) {
  yield* parts;
}
const raw = (status: number, body: string | Uint8Array, headers = {}): HttpResponse => ({
  status,
  headers: new Headers({ 'content-type': 'application/json; charset=utf-8', ...headers }),
  body: chunks(typeof body === 'string' ? utf8(body) : body),
});
const json = (body: unknown, status = 200, headers = {}) =>
  raw(status, JSON.stringify(body), headers);
const error = (status: number, code: string, headers = {}) =>
  json({ error: { code, message: 'secret-text', retryable: false } }, status, headers);
const devices = () => json({ devices: [] });
const rotated = (name = 'b', extra = {}) => json(session(name, extra));
const rejected = () => error(401, 'unauthorized');
const challenge = (nonce = 'n1') => error(401, 'use_dpop_nonce', { 'dpop-nonce': nonce });

const create = (extra: Partial<client.RequestClientOptions> = {}) =>
  client.createRequestClient({
    apiBase: 'https://api.example.com/base/',
    keys,
    session: stored(),
    now: () => NOW,
    saveSession: async (value) => {
      saved.push(value);
    },
    send: async (request) => {
      sent.push(request);
      const answer = answers.shift();
      if (!answer) throw new Error('offline');
      return typeof answer === 'function' ? await answer(request) : answer;
    },
    ...extra,
  });
const held = (answer: () => HttpResponse) => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const answerLater = async () => gate.then(answer);
  return {
    release: () => {
      release();
    },
    answer: answerLater,
  };
};
const proof = (request = sent.at(-1) as HttpRequest) => {
  const [header = '', payload = '', signature] = (request.headers.dpop as string).split('.');
  const signed = verifyEs256(
    publicKeyFromJwk(unb64(header).jwk as PublicKeyJwk),
    utf8(`${header}.${payload}`),
    fromBase64url(signature ?? '') as Uint8Array,
  );
  return { header: unb64(header), claims: unb64(payload), signed };
};
const fails = async (promise: Promise<unknown>) => {
  const caught: unknown = await promise.catch((e: unknown) => e);
  expect(caught).toBeInstanceOf(client.RequestError);
  const { endpointId, failure, details, message, cause } = caught as client.RequestError;
  expect(cause).toBeUndefined();
  return { caught, endpointId, failure, message, ...details };
};
const paths = () => sent.map((r) => r.url.slice(ROOT.length));

beforeEach(async () => {
  keys = new MemoryKeyStore();
  const { crv, kty, x, y } = await keys.generateSigningKey();
  jkt = await hash(JSON.stringify({ crv, kty, x, y }));
  [sent, saved, answers] = [[], [], []];
});

const navigation = {
  params: { provider: 'google' },
  query: {
    ...{ redirect_uri: 'https://a.test/done', code_challenge: zero(32) },
    ...{ dpop_jkt: zero(32), random32: zero(32) },
  },
};

describe('requests', () => {
  it('signs a fresh proof bound to method, URL, token and time', async () => {
    answers = [devices(), devices()];
    const api = create();
    await expect(api.call(list)).resolves.toEqual({ devices: [] });
    await api.call(list);
    const [first, second] = sent.map((r) => proof(r));
    const jwk = await keys.publicKey();
    expect(first?.signed).toBe(true);
    expect(first?.header).toEqual({ typ: 'dpop+jwt', alg: 'ES256', jwk });
    const bound = { htm: 'GET', htu: `${ROOT}/devices`, iat: NOW / 1000 };
    expect(first?.claims).toMatchObject({ ...bound, ath: await hash(token('a')) });
    expect(first?.claims.jti).not.toBe(second?.claims.jti);
    const headers = { authorization: `DPoP ${token('a')}` };
    const guards = { redirect: 'error', credentials: 'omit' };
    expect(sent[0]).toMatchObject({ method: 'GET', url: `${ROOT}/devices`, headers, ...guards });
    expect(sent[0]?.body).toBeUndefined();
  });

  it('encodes query and path, keeps the query out of htu and strips unknown keys', async () => {
    const page = { records: [], nextSeq: 0, hasMore: false };
    answers = [json({ ...page, extra: 1 })];
    const input = { params: { spaceId: SPACE }, query: { since: 0, limit: 5 } };
    await expect(create().call(at('sync.pull'), input)).resolves.toEqual(page);
    expect(paths()).toEqual([`/sync/${SPACE}?since=0&limit=5`]);
    expect(proof().claims.htu).toBe(`${ROOT}/sync/${SPACE}`);
  });

  it('sends proof-only calls without the token and none-auth calls without a proof', async () => {
    answers = [rotated(), json({ status: 'pending' })];
    const api = create();
    await api.call(login, { body: loginBody });
    expect(sent[0]?.headers.authorization).toBeUndefined();
    expect(sent[0]?.headers['content-type']).toBe('application/json');
    expect(JSON.parse(sent[0]?.body ?? '')).toEqual(loginBody);
    expect(proof().claims.ath).toBeUndefined();
    await api.call(reset, { body: email });
    expect(sent[1]?.headers).not.toHaveProperty('dpop');
    expect(sent[1]?.headers).not.toHaveProperty('authorization');
  });

  it('lists exactly the proof-only rows of the catalogue', () => {
    const catalogue = readFileSync(new URL('../../../docs/client-api.md', import.meta.url), 'utf8');
    const rows = catalogue.matchAll(/^\| `([\w.]+)`.*\| DPoP proof (?:only|\+ refresh)/gm);
    expect([...client.PROOF_ONLY].sort()).toEqual([...rows].map((row) => row[1]).sort());
  });

  it.each<[string, Endpoint, object]>([
    ['an unregistered endpoint', { ...list, method: 'POST' }, {}],
    ['a browser navigation', at('sso.start'), navigation],
    ['a manual refresh', at('auth.refresh'), { body: { refreshToken: 'x' } }],
    ['an unknown body key', login, { body: { ...loginBody, more: 1 } }],
    ['a body where there is none', list, { body: {} }],
    ['a query where there is none', list, { query: {} }],
    ['params where there are none', list, { params: {} }],
    ['a bad path param', at('keys.directory'), { params: { userId: '../x' } }],
    ['a bad query', at('sync.pull'), { params: { spaceId: SPACE }, query: { since: -1 } }],
  ])('refuses %s before sending', async (_, target, input) => {
    expect((await fails(create().call(target, input))).failure).toBe('invalid_request');
    expect(sent).toEqual([]);
  });

  it('refuses a push whose records are for another space', async () => {
    const record = {
      ...{ spaceId: SPACE, recordId: SPACE, epoch: 0, schemaVersion: 1, format: 1 },
      ...{ authorDeviceId: SPACE, version: 1, devSeq: 1, deleted: false },
      ...{ prevHash: zero(32), nonce: zero(24), ciphertext: zero(272), signature: zero(64) },
    };
    const push = async (spaceId: string) =>
      await create().call(at('sync.push'), { params: { spaceId }, body: { records: [record] } });
    answers = [json({ results: [] })];
    await expect(push(SPACE)).resolves.toEqual({ results: [] });
    const other = await fails(push('01890a5d-ac96-774b-bcce-b30200000002'));
    expect(other.failure).toBe('invalid_request');
    expect(sent).toHaveLength(1);
  });

  it.each(['http://a.test', 'https://u@a.test', 'https://:p@a.test', 'https://a.test/?q=1'])(
    'refuses the apiBase %s',
    (apiBase) => {
      expect(() => create({ apiBase })).toThrow('plain https');
      expect(() => create({ apiBase: 'https://a.test/#f' })).toThrow('plain https');
    },
  );
});

describe('hostile answers', () => {
  const body = JSON.stringify({ devices: [] });
  it.each<[string, Answer, string]>([
    ['a redirect status', raw(307, '', { location: 'https://evil.test' }), 'redirect'],
    ['a followed redirect', { ...devices(), redirected: true }, 'redirect'],
    ['another response URL', { ...devices(), url: 'https://evil.test/' }, 'redirect'],
    ['HTML', raw(200, body, { 'content-type': 'text/html' }), 'invalid_response'],
    ['broken JSON', raw(200, '{'), 'invalid_response'],
    ['a wrong shape', json({ devices: 'no' }), 'invalid_response'],
    ['bad UTF-8', raw(200, Buffer.from('{"devices":[],"x":"\xff"}', 'latin1')), 'invalid_response'],
    ['no body', { ...devices(), body: null }, 'invalid_response'],
    ['another success status', json({ devices: [] }, 201), 'invalid_response'],
    ['an error body under 400', error(202, 'forbidden'), 'invalid_response'],
    ['an unknown error shape', json({ oops: 1 }, 500), 'invalid_response'],
    ['a huge error code', error(400, 'a'.repeat(65)), 'invalid_response'],
  ])('rejects %s', async (_, answer, failure) => {
    answers = [answer];
    expect((await fails(create().call(list))).failure).toBe(failure);
    expect(sent).toHaveLength(1);
  });

  it('accepts its own URL as the response URL and stops reading over the size limit', async () => {
    const bytes = utf8(body);
    const split = (request: HttpRequest) => ({
      ...devices(),
      ...{ url: request.url, redirected: false },
      body: chunks(bytes.slice(0, -2), bytes.slice(-2)),
    });
    answers = [split, split];
    await create({ maxResponseBytes: bytes.length }).call(list);
    const failed = await fails(create({ maxResponseBytes: bytes.length - 1 }).call(list));
    expect(failed.failure).toBe('invalid_response');
  });

  it('reports transport failures without their cause', async () => {
    const offline = await fails(create().call(list));
    expect(offline).toMatchObject({ failure: 'transport', retryable: true });
    expect(offline.status).toBeUndefined();
    async function* broken() {
      yield new Uint8Array(1);
      throw new Error(token('a'));
    }
    answers = [{ ...devices(), body: broken() }];
    const cut = await fails(create().call(list));
    expect(cut).toMatchObject({ failure: 'transport', status: 200 });
    expect(cut.message).toBe('devices.list: transport');
  });

  it('surfaces server errors with status, code and Retry-After only', async () => {
    answers = [error(429, 'rate_limited', { 'retry-after': '7' }), error(403, 'forbidden')];
    const api = create();
    const limited = await fails(api.call(list));
    expect(limited).toMatchObject({ status: 429, code: 'rate_limited', retryAfterSeconds: 7 });
    expect(JSON.stringify(limited.caught)).not.toContain('secret-text');
    // A denied uncertified call is neither refreshed nor repeated.
    const denied = await fails(api.call(list));
    expect(denied).toMatchObject({ failure: 'server', code: 'forbidden' });
    expect(denied.retryAfterSeconds).toBeUndefined();
    expect(sent).toHaveLength(2);
  });

  it('keeps the device list of a cap refusal, and only of a 409', async () => {
    const details = { refusalId: 'r', devices: [] };
    const refusal = { code: 'device_limit_reached', message: '', retryable: false, details };
    answers = [json({ error: refusal }, 409), json({ error: refusal }, 400)];
    const ids = { userId: 'u_alice', serverName: 'a.test', deviceId: SPACE, createdAt: 1 };
    const dskPub = toBase64url(publicKeyFromJwk(await keys.publicKey()));
    const object = { ...ids, dskPub, securityLevel: 'software' };
    const input = { body: { certificate: { object, signature: zero(64) } } };
    const api = create();
    const register = async () => await fails(api.call(at('devices.register'), input));
    expect((await register()).deviceLimit).toEqual(details);
    expect((await register()).deviceLimit).toBeUndefined();
  });
});

describe('nonce', () => {
  it('retries once with a new proof, then reuses the latest nonce', async () => {
    answers = [challenge(), json({}, 200, { 'dpop-nonce': 'n2' }), devices()];
    const api = create();
    await api.call(logout);
    await api.call(list);
    expect(sent.map((r) => proof(r).claims.nonce)).toEqual([undefined, 'n1', 'n2']);
    expect(new Set(sent.map((r) => proof(r).claims.jti)).size).toBe(3);
  });

  it.each<[string, HttpResponse, number]>([
    ['repeats', challenge(), 2],
    ['has no nonce', error(401, 'use_dpop_nonce'), 1],
    ['has a malformed nonce', challenge('a "b"'), 1],
    ['has a huge nonce', challenge('a'.repeat(513)), 1],
    ['is not a 401', error(400, 'use_dpop_nonce', { 'dpop-nonce': 'n' }), 1],
  ])('gives up when the challenge %s', async (_, first, count) => {
    answers = [first, challenge('n2'), devices()];
    expect((await fails(create().call(logout))).code).toBe('use_dpop_nonce');
    expect(sent).toHaveLength(count);
  });

  it('does not repeat a call that sends no proof', async () => {
    answers = [challenge(), json({ status: 'pending' })];
    await fails(create().call(reset, { body: email }));
    expect(sent).toHaveLength(1);
  });
});

describe('refresh', () => {
  it('rotates once for parallel expired calls and saves before using the token', async () => {
    const first = () => {
      expect(saved).toEqual([{ session: session('b'), expiresAt: NOW + 600_000 }]);
      return devices();
    };
    answers = [rotated(), first, devices()];
    const api = create({ session: expired() });
    await Promise.all([api.call(list), api.call(list)]);
    expect(paths()).toEqual(['/auth/refresh', '/devices', '/devices']);
    expect(JSON.parse(sent[0]?.body ?? '')).toEqual({ refreshToken: 'refresh-a' });
    expect(sent[0]?.headers.authorization).toBeUndefined();
    expect(sent[1]?.headers.authorization).toBe(`DPoP ${token('b')}`);
  });

  it('does not rotate before the expiry margin', async () => {
    answers = [devices()];
    await create({ session: stored(NOW + 30_001) }).call(list);
    expect(paths()).toEqual(['/devices']);
  });

  it('answers a nonce challenge of the refresh with the same token', async () => {
    answers = [challenge(), rotated(), devices()];
    await create({ session: expired() }).call(list);
    expect(sent[1]?.body).toBe(sent[0]?.body);
  });

  it.each<[string, () => HttpResponse]>([
    ['unauthorized', rejected],
    ['a malformed session', () => json({ userId: 'u_alice' })],
    ['HTML', () => raw(200, '<p>', { 'content-type': 'text/html' })],
    ['another user', () => rotated('b', { userId: 'u_eve' })],
    ['another key', () => rotated('b', { accessToken: token('b', 'other') })],
    ['an unreadable token', () => rotated('b', { accessToken: 'a.!.c' })],
  ])('ends the session for all waiters on %s', async (_, answer) => {
    answers = [answer(), devices(), devices()];
    const api = create({ session: expired() });
    const [one, two] = await Promise.all([fails(api.call(list)), fails(api.call(list))]);
    expect(one.caught).toBe(two.caught);
    expect(one.endpointId).toBe('auth.refresh');
    expect(saved).toEqual([null]);
    expect((await fails(api.call(list))).failure).toBe('no_session');
    expect(sent).toHaveLength(1);
  });

  it.each<[string, HttpResponse]>([
    ['maintenance', error(503, 'disabled')],
    ['a redirect', raw(302, '')],
    ['another status saying unauthorized', error(403, 'unauthorized')],
    ['a proxy 401', raw(401, 'no', { 'content-type': 'text/plain' })],
  ])('keeps the token after %s', async (_, answer) => {
    answers = [answer, rotated(), devices()];
    const api = create({ session: expired() });
    await fails(api.call(list));
    expect(saved).toEqual([]);
    await api.call(list);
    expect(sent[1]?.body).toBe(sent[0]?.body);
  });

  it('retries the save, not the rotation, when saving failed', async () => {
    let broken = true;
    answers = [rotated(), devices()];
    const saveSession = async (value: StoredSession | null) => {
      if (broken) throw new Error(token('b'));
      saved.push(value);
    };
    const api = create({ session: expired(), saveSession });
    expect((await fails(api.call(list))).failure).toBe('session_not_saved');
    expect((await fails(api.call(list))).failure).toBe('session_not_saved');
    expect(sent).toHaveLength(1);
    broken = false;
    await api.call(list);
    expect(saved).toEqual([{ session: session('b'), expiresAt: NOW + 600_000 }]);
    expect(paths()).toEqual(['/auth/refresh', '/devices']);
  });

  it('refreshes and repeats a rejected read once', async () => {
    answers = [rejected(), rotated(), rejected(), devices()];
    expect((await fails(create().call(list))).code).toBe('unauthorized');
    expect(paths()).toEqual(['/devices', '/auth/refresh', '/devices']);
  });

  it('never repeats a rejected write, and rotates before the next call', async () => {
    answers = [rejected(), rotated(), devices()];
    const api = create();
    await fails(api.call(logout));
    expect(sent).toHaveLength(1);
    await api.call(list);
    expect(paths()).toEqual(['/auth/logout', '/auth/refresh', '/devices']);
  });

  it('does not rotate again when a late 401 names an old token', async () => {
    const late = held(rejected);
    answers = [late.answer, rejected(), rotated(), devices(), devices()];
    const api = create();
    const slow = api.call(list);
    await expect.poll(() => sent.length).toBe(1);
    await api.call(list);
    late.release();
    await slow;
    expect(paths().filter((p) => p === '/auth/refresh')).toHaveLength(1);
  });

  it.each([rotated, rejected])('lets a login made during a refresh win (%#)', async (answer) => {
    const late = held(answer);
    answers = [late.answer, devices(), devices()];
    const api = create({ session: expired() });
    const pending = api.call(list).catch((e: unknown) => e);
    await expect.poll(() => sent.length).toBe(1);
    await api.adoptSession(session('new'));
    late.release();
    await pending;
    await api.call(list);
    expect(saved.at(-1)?.session.refreshToken).toBe('refresh-new');
    expect(sent.at(-1)?.headers.authorization).toBe(`DPoP ${token('new')}`);
  });
});

describe('session', () => {
  it('adopts a bound session of one account, saves it and ends it with null', async () => {
    answers = [devices()];
    const api = create({ session: undefined as never });
    expect((await fails(api.call(list))).failure).toBe('no_session');
    await expect(api.adoptSession(session('b', { accessToken: token('b', 'x') }))).rejects.toThrow(
      'session_rejected',
    );
    await api.adoptSession(session('b'));
    await api.call(list);
    await api.adoptSession(null);
    expect((await fails(api.call(list))).failure).toBe('no_session');
    const other = api.adoptSession(session('b', { userId: 'u_eve' }));
    await expect(other).rejects.toThrow('session_rejected');
    expect(saved).toEqual([{ session: session('b'), expiresAt: NOW + 600_000 }, null]);
  });

  it('saves one session at a time and retries a failed latest save', async () => {
    const started: string[] = [];
    const first = held(devices);
    let broken = true;
    const saveSession = async (value: StoredSession | null) => {
      const name = value?.session.refreshToken ?? '';
      started.push(name);
      if (name === 'refresh-b') await first.answer();
      else if (broken) throw new Error('disk full');
      saved.push(value);
    };
    const api = create({ saveSession });
    const one = api.adoptSession(session('b'));
    await expect.poll(() => started.length).toBe(1);
    const two = fails(api.adoptSession(session('c')));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(started).toEqual(['refresh-b']);
    first.release();
    await one;
    expect((await two).failure).toBe('session_not_saved');
    broken = false;
    answers = [devices()];
    await api.call(list);
    expect(saved.at(-1)?.session.refreshToken).toBe('refresh-c');
  });

  it('refuses to adopt a malformed session', async () => {
    const adopted = await fails(create().adoptSession({ userId: 'u_alice' } as never));
    expect(adopted.failure).toBe('session_rejected');
    expect(saved).toEqual([]);
  });

  it('validates a stored session', () => {
    expect(client.StoredSession.safeParse(stored()).success).toBe(true);
    expect(client.StoredSession.safeParse({ session: session() }).success).toBe(false);
    expect(() => create({ session: { session: {}, expiresAt: 1 } as never })).toThrow();
  });
});
