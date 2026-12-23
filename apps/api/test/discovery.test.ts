import { encodeServerKey } from '@moneta/crypto';
import { DISCOVERY_PATH as PROTOCOL_PATH, DiscoveryDocument } from '@moneta/protocol';
import { resetLogSink, setLogSink } from '@moneta/observability';
import { writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { once } from 'node:events';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished } from 'vitest';
import { createApp } from '../src/app.js';
import { boot } from '../src/boot.js';
import { ConfigError, ConfigModule, monetaConfigSchema } from '../src/config/index.js';
import { buildDiscoveryDocument } from '../src/discovery/discovery-document.js';
import { DiscoveryController } from '../src/discovery/discovery.controller.js';
import { RootController } from '../src/discovery/root.controller.js';
import { GenericModule } from '../src/modules/generic/generic.module.js';
import { RequestContextModule } from '../src/request-context/request-context.module.js';
import { buildRoleModules } from '../src/roles/build-role-modules.js';
import { DISCOVERY_PATH } from '../src/roles/unversioned.js';
import { ServerKeyModule } from '../src/server-key/server-key.module.js';
import type { ServerKeyStore } from '../src/server-key/server-key.js';
import { fixture, prepare } from './config/fixtures/files.js';

afterEach(() => {
  resetLogSink();
});

const connection = { host: 'db', database: 'moneta', user: 'moneta', password: 'moneta' };
const postgres = { driver: 'postgres', postgres: connection };

const publicKey = new Uint8Array(32).fill(7);
const store: ServerKeyStore = {
  current: { id: 'key', publicKey },
  sign: () => new Uint8Array(64),
  retired: [],
};

const config = (overlay: Record<string, object> = {}) =>
  monetaConfigSchema.parse({
    storage: { driver: 'memory' },
    ...overlay,
    server: { server_name: 'example.com', ...overlay['server'] },
  });
const build = (overlay: Record<string, object> = {}) =>
  buildDiscoveryDocument(config(overlay), publicKey);

async function app(overlay: Record<string, object> = {}) {
  const parsed = config(overlay);
  const created = await createApp({
    modules: [
      ConfigModule.forRoot(parsed),
      ServerKeyModule.forRoot(store),
      RequestContextModule,
      ...buildRoleModules(parsed),
    ],
  });
  onTestFinished(() => created.close());
  return created;
}

it('builds the default document', () => {
  const document = build();
  expect(DiscoveryDocument.parse(document)).toEqual(document);
  expect(document).toEqual({
    serverName: 'example.com',
    apiBase: 'https://example.com',
    versions: ['v1'],
    capabilities: ['chat', 'history.from_join'],
    registration: {
      enabled: false,
      requiresToken: false,
      requiresEmailVerification: true,
      captcha: { provider: 'none' },
    },
    terms: { required: false, documents: [] },
    serverKey: encodeServerKey(publicKey),
  });
});

it('maps every published setting', () => {
  const documents = [{ name: 'Terms', url: 'https://example.com/terms' }];
  const document = build({
    server: { public_base_url: 'https://api.example.com', discovery_extra: { support: 'x' } },
    registration: {
      enabled: true,
      requires_token: true,
      requires_email_verification: false,
      hide_email_in_use: false,
      captcha: { provider: 'turnstile', site_key: 'site' },
    },
    terms: { require_at_registration: true, version: '2', documents },
  });
  expect(document).toMatchObject({
    apiBase: 'https://api.example.com',
    support: 'x',
    terms: { required: true, documents },
  });
  expect(document.registration).toEqual({
    enabled: true,
    requiresToken: true,
    requiresEmailVerification: false,
    captcha: { provider: 'turnstile', siteKey: 'site' },
  });
});

it('omits the site key without a captcha provider', () => {
  const document = build({ registration: { captcha: { provider: 'none', site_key: 'site' } } });
  expect(document.registration.captcha).toEqual({ provider: 'none' });
});

const on = { client_ids: ['id'] };
const off = { enabled: false, client_ids: ['id'] };

it.each([
  [['all'], { google: on, apple: off }, ['sso.google', 'chat']],
  [['all'], { google: off, apple: on }, ['sso.apple', 'chat']],
  [['all'], { google: { enabled: true }, apple: { enabled: true } }, ['chat']],
  [['generic'], {}, []],
  [['generic', 'messages'], {}, ['chat']],
])('computes capabilities for roles %j and %j', (roles, native, expected) => {
  const given = config({
    instance: { roles },
    storage: postgres,
    sso: { native },
  });
  expect(buildDiscoveryDocument(given, publicKey).capabilities).toEqual([
    ...expected,
    'history.from_join',
  ]);
});

it.each([
  'serverName',
  'serverKey',
  'apiBase',
  'versions',
  'capabilities',
  'registration',
  'terms',
])('rejects discovery_extra overriding %s', (key) => {
  expect(() => build({ server: { discovery_extra: { [key]: 'x' } } })).toThrow(
    `server.discovery_extra.${key}`,
  );
});

it.each(['a-.example.com', `${'a'.repeat(64)}.com`])(
  'refuses %s, which the config accepts and clients reject',
  (server_name) => {
    expect(() => build({ server: { server_name } })).toThrow(ConfigError);
    expect(() => build({ server: { server_name } })).toThrow('discovery.serverName');
  },
);

it('serves a public, cacheable, CORS-readable document, also while disabled', async () => {
  expect(DISCOVERY_PATH).toBe(PROTOCOL_PATH);
  const server = await app({ server: { disabled: true } });
  const response = await server.inject({
    url: DISCOVERY_PATH,
    headers: { origin: 'https://w.io' },
  });
  expect(response.statusCode).toBe(200);
  expect(DiscoveryDocument.parse(response.json())).toEqual(response.json());
  expect(response.headers).toMatchObject({
    'cache-control': 'public, max-age=300',
    'access-control-allow-origin': '*',
  });
  expect(response.headers['access-control-allow-credentials']).toBeUndefined();
  expect((await server.inject({ url: '/' })).statusCode).toBe(503);
  expect(response.headers['x-request-id']).toBeTruthy();
});

it.each([
  { server: { serve_discovery: false, discovery_extra: { serverKey: 'x' } } },
  { instance: { roles: ['sync'] }, storage: postgres },
])('answers 404 for %j', async (overlay) => {
  const server = await app(overlay);
  const response = await server.inject(DISCOVERY_PATH);
  expect(response.statusCode).toBe(404);
  expect(response.headers['access-control-allow-origin']).toBeUndefined();
  expect(response.headers['cache-control']).toBeUndefined();
});

it.each([
  ['https://app.example.com', 'https://app.example.com/'],
  ['http://bücher.example/ä', 'http://xn--bcher-kva.example/%C3%A4'],
])('redirects the root to %s', async (web_client_url, location) => {
  const server = await app({ server: { web_client_url, serve_discovery: false } });
  const response = await server.inject('/');
  expect(response.statusCode).toBe(302);
  expect(response.headers['location']).toBe(location);
  expect(response.body).toBe('');
  expect(response.headers['access-control-allow-origin']).toBeUndefined();
});

it('answers 404 JSON at the root without a web client', async () => {
  const response = await (await app()).inject('/');
  expect(response.statusCode).toBe(404);
  expect(response.headers['content-type']).toContain('application/json');
});

it('mounts in the generic module and stays silent without config or key', async () => {
  expect(Reflect.getMetadata('providers', GenericModule)).toContain(DiscoveryController);
  expect(Reflect.getMetadata('controllers', GenericModule)).toContain(RootController);
  for (const modules of [[], [ConfigModule.forRoot(config())]]) {
    const server = await createApp({ modules });
    onTestFinished(() => server.close());
    expect((await server.inject(DISCOVERY_PATH)).statusCode).toBe(404);
    expect((await server.inject('/')).statusCode).toBe(404);
  }
});

async function bootArgs(overlay: object) {
  const { dir, paths } = await prepare([fixture('minimal.yaml')], onTestFinished);
  const probe = createServer().listen(0);
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  await once(probe.close(), 'close');
  const file = join(dir, 'instance.yaml');
  const yaml = {
    instance: { listen: { port, bind: ['127.0.0.1'] } },
    ...overlay,
    server: {
      signing_key_path: join(dir, 'signing.key'),
      ...(overlay as { server?: object }).server,
    },
  };
  await writeFile(file, JSON.stringify(yaml));
  return { port, argv: [...paths, file].flatMap((path) => ['--config', path]) };
}

it('serves discovery from a booted server without any secret', async () => {
  setLogSink(() => {});
  const secret = 'PLANTED-SECRET-0123456789';
  const { port, argv } = await bootArgs({
    registration: {
      shared_secret: secret,
      captcha: { provider: 'hcaptcha', site_key: 'public-site-key', secret },
    },
    email: { from: 'a@example.com' },
  });
  const server = await boot(argv);
  onTestFinished(() => server.close());
  const response = await fetch(`http://127.0.0.1:${String(port)}${DISCOVERY_PATH}`);
  const body = await response.text();
  expect(response.status).toBe(200);
  expect(DiscoveryDocument.parse(JSON.parse(body)).registration.captcha.siteKey).toBe(
    'public-site-key',
  );
  expect(body).not.toContain(secret);
});

it('fails startup when discovery_extra overrides a fixed key', async () => {
  setLogSink(() => {});
  const { argv } = await bootArgs({ server: { discovery_extra: { serverKey: 'x' } } });
  await expect(boot(argv)).rejects.toThrow('server.discovery_extra.serverKey');
});
