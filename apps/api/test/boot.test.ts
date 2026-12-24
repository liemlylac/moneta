import { resetLogSink, setLogSink } from '@moneta/observability';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createServer, Server, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { boot } from '../src/boot.js';
import { METRICS } from '../src/metrics/metrics.module.js';
import { SERVER_KEY } from '../src/server-key/server-key.module.js';
import type { MetricsRegistry } from '../src/metrics/counters.js';
import { fixture, prepare } from './config/fixtures/files.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const SECRET = 's'.repeat(43);
afterEach(() => {
  resetLogSink();
  vi.restoreAllMocks();
});

async function freePort() {
  const server = createServer().listen(0);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  await once(server.close(), 'close');
  return port;
}

async function setup(overlay: object = {}) {
  const { dir, paths } = await prepare([fixture('minimal.yaml')], onTestFinished);
  const port = await freePort();
  const file = join(dir, 'instance.yaml');
  const yaml = {
    server: { signing_key_path: join(dir, 'signing.key') },
    storage: { driver: 'memory' },
    instance: { listen: { port, bind: ['127.0.0.1'] } },
    ...overlay,
  };
  await writeFile(file, JSON.stringify(yaml));
  const argv = [...paths, file].flatMap((path) => ['--config', path]);
  return { dir, port, argv };
}
const health = (port: number, host = '127.0.0.1') =>
  fetch(`http://${host}:${String(port)}/_moneta/health`);

it('serves, counts without logs, drains on close', async () => {
  const { port, argv } = await setup({ observability: { logging: { format: 'text' } } });
  const write = vi.spyOn(process.stdout, 'write');
  const server = await boot(argv);
  expect(write).toHaveBeenCalledWith(expect.stringContaining('[info] framework.event'));
  onTestFinished(() => server.close());
  const lines: unknown[] = [];
  setLogSink((entry) => lines.push(entry));
  expect(server.port).toBe(port);
  expect((await health(port)).headers.get('x-request-id')).toBeTruthy();
  expect([lines, server.app.get<unknown>(SERVER_KEY)]).toMatchObject([[], { retired: [] }]);
  expect(server.app.get<MetricsRegistry>(METRICS).snapshot()).toEqual([
    { name: 'http_requests_total', labels: { status: '2xx' }, value: 1 },
  ]);
  const headers = { 'content-type': 'application/json', 'content-length': '2' };
  const slow = request({ port, host: '127.0.0.1', method: 'POST', path: '/x', headers });
  const response = once(slow, 'response');
  slow.write('{');
  await new Promise((done) => setTimeout(done, 50));
  const closed = vi.fn();
  const closing = server.close().then(closed);
  await new Promise((done) => setTimeout(done, 50));
  expect(closed).not.toHaveBeenCalled();
  slow.end('}');
  expect((await response)[0]).toMatchObject({ statusCode: 404 });
  await closing;
  await expect(health(port)).rejects.toThrow();
});

it('binds all addresses or none, or a socket', async () => {
  const port = await freePort();
  const listen = { port, bind: ['127.0.0.1', '::1'] };
  const { dir, argv } = await setup({ instance: { listen } });
  const taken = createServer().listen(port, '::1');
  await once(taken, 'listening');
  await expect(boot(argv)).rejects.toMatchObject({ code: 'EADDRINUSE' });
  await expect(health(port)).rejects.toThrow();
  taken.close();
  const server = await boot(argv);
  expect((await health(port)).status).toBe(200);
  expect(await (await health(port, '[::1]')).json()).toEqual({ status: 'ok' });
  await server.close();
  await expect(health(port, '[::1]')).rejects.toThrow();
  const path = join(dir, 's');
  const socket = await setup({ instance: { listen: { path, mode: '0600' } } });
  const local = await boot(socket.argv);
  expect(local.port).toBeUndefined();
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  await local.close();
});

it.each<[string, object, string[] | undefined, string]>([
  ['no --config', {}, [], '--config'],
  ['an unknown option', {}, [`--${SECRET}`], '--config'],
  ['a bad config file', { limits: { nope: 1 } }, undefined, 'limits.nope'],
  ['a key error', { server: { signing_key_path: '/dev/null/k' } }, undefined, 'signing_key_path'],
  ['a role error', { instance: { roles: ['federation_reader'] } }, undefined, 'instance.roles'],
])('rejects %s before listening', async (_name, overlay, argv, key) => {
  const config = await setup(overlay);
  const listen = vi.spyOn(Server.prototype, 'listen');
  const error = (await boot(argv ?? config.argv).catch((error: unknown) => error)) as Error;
  expect(error).toMatchObject({ name: 'ConfigError', message: expect.stringContaining(key) });
  expect(error.message).not.toContain(SECRET);
  expect(error.message).not.toContain('/dev/null');
  expect(listen).not.toHaveBeenCalled();
});

const ERROR = `new RangeError('${SECRET}')`;
const MAIN = `await import('../src/main.js');`;
const FAILING_CHECK = `
  import { Server } from 'node:net';
  import { startupChecks } from '../src/boot.js';
  Server.prototype.listen = () => { throw new Error('listened'); };
  startupChecks.push(async ({ config }) => { if (config.instance.name) throw ${ERROR}; });
  ${MAIN}`;

it.each([
  [FAILING_CHECK, true, 'boot.failed RangeError unknown'],
  [MAIN, false, '--config: usage'],
  [`${MAIN} setImmediate(() => { throw ${ERROR}; });`, true, 'process.uncaught Range'],
  [`${MAIN} void Promise.reject(${ERROR});`, true, 'process.uncaught RangeError'],
])('main exits 1, hiding error text: %s', { timeout: 40_000 }, async (script, config, line) => {
  const argv = config ? (await setup()).argv : [];
  const dir = await mkdtemp(join(root, '.boot-'));
  onTestFinished(() => rm(dir, { recursive: true }));
  const entry = join(dir, 'entry.ts');
  await writeFile(entry, script);
  const child = promisify(execFile)(
    process.execPath,
    ['--import', '@swc-node/register/esm-register', entry, ...argv],
    { cwd: root, timeout: 30_000 },
  );
  const failure = (await child.catch((error: unknown) => error)) as Record<string, string>;
  const { code, stdout = '', stderr = '' } = failure;
  expect(code).toBe(1);
  expect(stdout + stderr).toContain(line);
  expect(stdout + stderr).not.toContain(SECRET);
});

it('reads no environment variable', async () => {
  const src = join(root, 'src');
  for (const file of await readdir(src, { recursive: true })) {
    const text = file.endsWith('.ts') ? await readFile(join(src, file), 'utf8') : '';
    expect(text.replace(/delete process\.env\.\w+;/g, ''), file).not.toContain('process.env');
  }
});
