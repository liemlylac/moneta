import * as crypto from '@moneta/crypto';
import { ENDPOINTS, encodePushRecord, type Endpoint } from '@moneta/protocol';
import { fromBase64url, toBase64url } from '@moneta/schema';
import { expect, it } from 'vitest';
import * as client from '../../src/client/request.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302${n.toString().padStart(8, '0')}`;
const b64 = (value: unknown) => toBase64url(new TextEncoder().encode(JSON.stringify(value)));
const at = (name: string) => ENDPOINTS.find((e) => e.id === name) as Endpoint;

it('logs in, expires, rotates once and pushes a signed record through a nonce peer', async () => {
  const keys = new crypto.MemoryKeyStore();
  const jkt = toBase64url(crypto.jwkThumbprint(await keys.generateSigningKey()));
  const seen = new Set<unknown>();
  const saved: string[] = [];
  let issued = 0;
  let pushed: unknown[] = [];
  let clock = Date.now();
  const session = () => ({
    ...{ userId: 'u_alice', expiresIn: 600, provisional: false },
    accessToken: `${b64({ issued: ++issued })}.${b64({ cnf: { jkt } })}.sig`,
    refreshToken: `refresh-${String(issued)}`,
  });
  const send = async ({ url, headers, body = '{}' }: client.HttpRequest) => {
    const claims = JSON.parse(
      new TextDecoder().decode(fromBase64url(headers.dpop?.split('.')[1] ?? '')),
    ) as { jti: string; nonce?: string };
    const reply = (status: number, json: unknown) =>
      new Response(JSON.stringify(json), {
        status,
        headers: { 'content-type': 'application/json', 'dpop-nonce': 'n' },
      });
    const refuse = (code: string) => reply(401, { error: { code, message: '', retryable: true } });
    if (seen.has(claims.jti)) return refuse('unauthorized');
    seen.add(claims.jti);
    if (claims.nonce !== 'n') return refuse('use_dpop_nonce');
    const { refreshToken, records } = JSON.parse(body) as Record<string, unknown>;
    if (url.endsWith('/auth/login/finish')) return reply(200, session());
    if (url.endsWith('/auth/refresh'))
      return refreshToken === `refresh-${String(issued)}`
        ? reply(200, session())
        : refuse('unauthorized');
    if (Array.isArray(records)) {
      pushed = records;
      return reply(200, { results: [{ recordId: id(3), outcome: 'row', seq: 1 }] });
    }
    return reply(200, { records: pushed, nextSeq: 1, hasMore: false });
  };
  const api = client.createRequestClient({
    ...{ apiBase: 'https://api.example.com', keys, send, now: () => clock },
    saveSession: async (value) => {
      saved.push(value?.session.refreshToken ?? '');
    },
  });

  const finish = { flowId: 'flow', loginFinish: toBase64url(new Uint8Array(64)) };
  const login = await api.call(at('auth.loginFinish'), { body: finish });
  await api.adoptSession(login as client.StoredSession['session']);
  clock += 600_000;

  const header = { spaceId: id(1), recordId: id(3), authorDeviceId: id(2) };
  const record = await crypto.encryptRecord(
    {
      ...header,
      epoch: 0,
      schemaVersion: 1,
      version: 1,
      devSeq: 1,
      prevHash: crypto.GENESIS_PREV_HASH,
    },
    { payload: 'private', deleted: false, seen: {}, keyringHead: null },
    crypto.generateSpaceKey(),
    keys,
  );
  const push = encodePushRecord(record, false);
  const params = { spaceId: id(1) };
  const results = await api.call(at('sync.push'), { params, body: { records: [push] } });
  const page = await api.call(at('sync.pull'), { params, query: { since: 0, limit: 10 } });

  expect(results).toEqual({ results: [{ recordId: id(3), outcome: 'row', seq: 1 }] });
  expect(page).toMatchObject({ records: [push], nextSeq: 1 });
  expect(saved).toEqual(['refresh-1', 'refresh-2']);
});
