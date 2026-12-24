import { Controller, Get, Module, Post } from '@nestjs/common';
import { resetLogSink } from '@moneta/observability';
import { readFile } from 'node:fs/promises';
import type { InjectOptions } from 'fastify';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { createApp } from '../src/app.js';
import { ConfigModule, monetaConfigSchema } from '../src/config/index.js';
import { corsSchema } from '../src/config/sections/tasks.js';
import {
  CORS_EXPOSED_HEADERS,
  CORS_METHODS,
  CORS_REQUEST_HEADERS,
} from '../src/cors/register-cors.js';
import { RequestContextModule } from '../src/request-context/request-context.module.js';
import { buildRoleModules } from '../src/roles/build-role-modules.js';
import { RoleRoute } from '../src/roles/role-route.js';
import { DISCOVERY_PATH, HEALTH_PATH } from '../src/roles/unversioned.js';
import { ServerKeyModule } from '../src/server-key/server-key.module.js';
import type { ServerKeyStore } from '../src/server-key/server-key.js';

afterEach(resetLogSink);

const APP = 'https://app.example.com';
const DEV = 'http://localhost:5173';
const UNLISTED = 'https://other.example.com';
const URL_OK = '/_moneta/client/v1/users/ok';
const URL_FAIL = '/_moneta/client/v1/users/fail';

@RoleRoute('generic')
@Controller()
class FixtureController {
  @Get(URL_OK)
  ok() {
    return {};
  }

  @Post(URL_OK)
  post() {
    return {};
  }

  @Get(URL_FAIL)
  fail() {
    throw new Error('boom');
  }
}

@Module({ controllers: [FixtureController] })
class FixtureModule {}

const store: ServerKeyStore = {
  current: { id: 'key', publicKey: new Uint8Array(32).fill(7) },
  sign: () => new Uint8Array(64),
  retired: [],
};

interface Options {
  origins?: string[];
  server?: Record<string, unknown>;
  roles?: string[];
}

async function start({ origins = [APP, DEV], server = {}, roles }: Options = {}) {
  const connection = { host: 'db', database: 'moneta', user: 'moneta', password: 'moneta' };
  const config = monetaConfigSchema.parse({
    server: { server_name: 'example.com', ...server },
    storage: roles ? { driver: 'postgres', postgres: connection } : { driver: 'memory' },
    cors: { allowed_origins: origins },
    ...(roles && { instance: { roles } }),
  });
  const app = await createApp({
    modules: [
      ConfigModule.forRoot(config),
      ServerKeyModule.forRoot(store),
      RequestContextModule,
      ...(roles ? [] : [FixtureModule]),
      ...buildRoleModules(config),
    ],
  });
  onTestFinished(() => app.close());
  return app;
}

const preflight = (origin: string, url = URL_OK, method = 'POST'): InjectOptions => ({
  method: 'OPTIONS',
  url,
  headers: {
    origin,
    'access-control-request-method': method,
    'access-control-request-headers': 'authorization,dpop,content-type,x-other',
  },
});

const corsHeaders = (headers: object) =>
  Object.fromEntries(
    Object.entries(headers).filter(([name]) => name.startsWith('access-control-')),
  );

const readable = (origin: string) => ({
  'access-control-allow-origin': origin,
  'access-control-expose-headers': 'DPoP-Nonce, Retry-After',
});

describe('a listed origin', () => {
  it.each([APP, DEV])('%s passes a preflight without credentials', async (origin) => {
    const app = await start();
    const answer = await app.inject(preflight(origin));
    expect(answer.statusCode).toBe(204);
    expect(answer.body).toBe('');
    expect(corsHeaders(answer.headers)).toEqual({
      ...readable(origin),
      'access-control-allow-methods': 'GET, HEAD, POST, PUT, DELETE',
      'access-control-allow-headers': 'Authorization, DPoP, Content-Type',
    });
    expect(answer.headers['vary']).toBe('Origin');
  });

  it('reads a simple response', async () => {
    const app = await start();
    const answer = await app.inject({ url: URL_OK, headers: { origin: APP } });
    expect(answer.statusCode).toBe(200);
    expect(corsHeaders(answer.headers)).toEqual(readable(APP));
    expect(answer.headers['vary']).toBe('Origin');
  });

  it.each([
    [500, { url: URL_FAIL }],
    [404, { url: '/nowhere' }],
    [400, { method: 'POST', url: URL_OK, payload: '{' }],
  ] as const)('reads a %i', async (status, request) => {
    const app = await start();
    const answer = await app.inject({
      ...request,
      headers: { origin: APP, 'content-type': 'application/json' },
    });
    expect(answer.statusCode).toBe(status);
    expect(corsHeaders(answer.headers)).toEqual(readable(APP));
    expect(answer.headers['vary']).toBe('Origin');
  });
});

describe('an unlisted origin', () => {
  it.each([
    UNLISTED,
    'https://app.example.com.evil.test',
    'https://evil-app.example.com',
    'https://app.example.com:8443',
    'http://app.example.com',
    'https://APP.example.com',
    'https://app.example.com/',
    'http://localhost:5174',
    'null',
    '*',
  ])('%s gets no CORS header', async (origin) => {
    const app = await start();
    const simple = await app.inject({ url: URL_OK, headers: { origin } });
    expect(simple.statusCode).toBe(200);
    expect(corsHeaders(simple.headers)).toEqual({});
    expect(simple.headers['vary']).toBe('Origin');
    const before = await app.inject(preflight(origin));
    expect(before.statusCode).toBe(404);
    expect(corsHeaders(before.headers)).toEqual({});
    expect(before.headers['vary']).toBe('Origin');
  });

  it('varies on Origin also when a request has none, so that no cache mixes them', async () => {
    const app = await start();
    const answer = await app.inject(URL_OK);
    expect(corsHeaders(answer.headers)).toEqual({});
    expect(answer.headers['vary']).toBe('Origin');
  });

  it('refuses a preflight that names no method', async () => {
    const app = await start();
    const answer = await app.inject({ method: 'OPTIONS', url: URL_OK, headers: { origin: APP } });
    expect(answer.statusCode).toBe(400);
  });
});

describe('an empty list', () => {
  it('adds nothing and answers no preflight', async () => {
    const app = await start({ origins: [] });
    const requests: InjectOptions[] = [{ url: URL_OK, headers: { origin: APP } }, preflight(APP)];
    for (const request of requests) {
      const answer = await app.inject(request);
      expect(answer.statusCode).toBe(request.method === 'OPTIONS' ? 404 : 200);
      expect(corsHeaders(answer.headers)).toEqual({});
      expect(answer.headers['vary']).toBeUndefined();
    }
  });
});

describe('maintenance', () => {
  const server = { disabled: true, disabled_message: 'Back soon' };

  it('lets a listed origin read the message', async () => {
    const app = await start({ server });
    expect((await app.inject(preflight(APP))).statusCode).toBe(204);
    const answer = await app.inject({ url: URL_OK, headers: { origin: APP } });
    expect(answer.statusCode).toBe(503);
    expect(answer.json()).toMatchObject({ error: { message: 'Back soon' } });
    expect(answer.headers['retry-after']).toBeDefined();
    expect(corsHeaders(answer.headers)).toEqual(readable(APP));
    expect(answer.headers['vary']).toBe('Origin');
  });

  it('shows an unlisted origin nothing new', async () => {
    const app = await start({ server });
    for (const request of [
      preflight(UNLISTED),
      { url: URL_OK, headers: { origin: UNLISTED } },
    ] as const) {
      const answer = await app.inject(request);
      expect(answer.statusCode).toBe(503);
      expect(corsHeaders(answer.headers)).toEqual({});
    }
  });
});

describe('discovery', () => {
  it.each([APP, UNLISTED, undefined])('answers one * to %s', async (origin) => {
    for (const disabled of [false, true]) {
      const app = await start({ server: { disabled } });
      const headers = origin === undefined ? {} : { origin };
      const answer = await app.inject({ url: DISCOVERY_PATH, headers });
      expect(answer.statusCode).toBe(200);
      expect(answer.headers['access-control-allow-origin']).toBe('*');
      expect(answer.headers).not.toHaveProperty('access-control-allow-credentials');
    }
  });
});

describe('one role per instance', () => {
  it.each(['generic', 'sync'])('%s boots and answers a preflight', async (role) => {
    const app = await start({ roles: [role] });
    expect((await app.inject(preflight(APP, HEALTH_PATH, 'GET'))).statusCode).toBe(204);
  });
});

describe('header and method lists', () => {
  it('hold what the client API documents', async () => {
    const spec = await readFile(
      new URL('../../../spec/client-api.v1.openapi.json', import.meta.url),
      'utf8',
    );
    const { paths } = JSON.parse(spec) as { paths: Record<string, Record<string, unknown>> };
    const documented = Object.values(paths).flatMap((path) => Object.keys(path));
    for (const method of documented) expect(CORS_METHODS).toContain(method.toUpperCase());
    expect(CORS_REQUEST_HEADERS).toEqual(['Authorization', 'DPoP', 'Content-Type']);
    expect(CORS_EXPOSED_HEADERS).toEqual(['DPoP-Nonce', 'Retry-After']);
    for (const list of [CORS_METHODS, CORS_REQUEST_HEADERS, CORS_EXPOSED_HEADERS]) {
      expect(Object.isFrozen(list)).toBe(true);
    }
  });
});

describe('cors.allowed_origins', () => {
  it.each([APP, DEV, 'http://[::1]:5173', 'https://10.0.0.1:8443'])('takes %s', (origin) => {
    expect(corsSchema.parse({ allowed_origins: [origin] }).allowed_origins).toEqual([origin]);
  });

  it.each([
    '*',
    'null',
    '',
    'app.example.com',
    'https://*.example.com',
    'https://app.example.com/',
    'https://app.example.com/path',
    'https://app.example.com?x=1',
    'https://app.example.com?',
    'https://app.example.com#x',
    'https://user@app.example.com',
    'https://app.example.com:443',
    'https://App.example.com',
    ' https://app.example.com',
    'file:///tmp',
    'ftp://app.example.com',
  ])('refuses %j', (origin) => {
    const parsed = corsSchema.safeParse({ allowed_origins: [APP, origin] });
    expect(parsed.error?.issues.map(({ path }) => path)).toEqual([['allowed_origins', 1]]);
  });
});
