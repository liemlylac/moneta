import { Controller, Get, Module, Req } from '@nestjs/common';
import { resetLogSink, setLogSink, type LogSink } from '@moneta/observability';
import type { FastifyRequest } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { ConfigModule } from '../src/config/config.module.js';
import { monetaConfigSchema } from '../src/config/index.js';
import { resolveClientIp, resolveClientProto } from '../src/request-context/client-ip.js';
import * as hooks from '../src/request-context/hooks.js';
import { RequestContextModule } from '../src/request-context/request-context.module.js';
import { buildRoleModules } from '../src/roles/build-role-modules.js';
import { RoleRoute } from '../src/roles/role-route.js';
import { DISCOVERY_PATH, HEALTH_PATH } from '../src/roles/unversioned.js';
import { MonetaLogger } from '../src/telemetry/moneta-logger.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROXIES = ['10.0.0.0/8', 'fd00::/8'];

const request = (remoteAddress?: string, xff?: string | string[], proto?: string) => ({
  socket: { remoteAddress },
  headers: { 'x-forwarded-for': xff, 'x-forwarded-proto': proto },
});

describe('resolveClientIp', () => {
  it.each([
    ['ignores the header of an untrusted peer', '203.0.113.9', '1.1.1.1', '203.0.113.9'],
    ['uses the header of a trusted peer', '10.0.0.1', '198.51.100.7', '198.51.100.7'],
    ['skips trusted hops', '10.0.0.1', '198.51.100.7, 10.0.0.2', '198.51.100.7'],
    [
      'stops at the first untrusted hop',
      '10.0.0.1',
      '1.1.1.1, 198.51.100.7,10.0.0.2',
      '198.51.100.7',
    ],
    ['takes the leftmost of an all-trusted chain', '10.0.0.1', '10.0.0.3, 10.0.0.2', '10.0.0.3'],
    ['keeps the peer without a header', '10.0.0.1', undefined, '10.0.0.1'],
    ['stops at an unreadable entry', '10.0.0.1', '1.1.1.1, unknown, 10.0.0.2', '10.0.0.2'],
    ['refuses a port', '10.0.0.1', '198.51.100.7:4000', '10.0.0.1'],
    ['refuses a zone id', '10.0.0.1', 'fe80::1%eth0', '10.0.0.1'],
    ['refuses shorthand IPv4', '10.0.0.1', '127.1', '10.0.0.1'],
    ['trusts a mapped peer', '::ffff:10.0.0.1', '198.51.100.7', '198.51.100.7'],
    ['unmaps an untrusted peer', '::FFFF:203.0.113.9', '1.1.1.1', '203.0.113.9'],
    ['unmaps a hop', '10.0.0.1', '::ffff:198.51.100.7, ::ffff:a00:2', '198.51.100.7'],
    ['canonicalises IPv6', 'fd00::1', '2001:DB8:0:0::0001', '2001:db8::1'],
    ['drops the zone of the peer', 'fe80::1%en0', '1.1.1.1', 'fe80::1'],
    ['has no address without an IP socket', undefined, '1.1.1.1', undefined],
  ])('%s', (_name, peer, xff, expected) => {
    expect(resolveClientIp(request(peer, xff), PROXIES)).toBe(expected);
  });

  it('joins repeated headers, accepts mapped ranges and trusts nobody by default', () => {
    const split = request('10.0.0.1', ['1.1.1.1', '198.51.100.7']);
    expect(resolveClientIp(split, PROXIES)).toBe('198.51.100.7');
    const via = (ranges: string[]) => resolveClientIp(request('10.0.0.1', '1.1.1.1'), ranges);
    expect(via(['::ffff:10.0.0.0/104'])).toBe('1.1.1.1');
    expect([via([]), via(['::/0'])]).toEqual(['10.0.0.1', '10.0.0.1']);
  });
});

describe('resolveClientProto', () => {
  it.each([
    ['10.0.0.1', false, 'HTTPS', 'https'],
    ['10.0.0.1', false, 'https, http', 'http'],
    ['10.0.0.1', true, 'gopher', 'https'],
    ['10.0.0.1', true, undefined, 'https'],
    ['203.0.113.9', false, 'https', 'http'],
    ['203.0.113.9', true, 'http', 'https'],
    [undefined, false, 'https', 'http'],
  ])('peer %s, TLS %s, header %s: %s', (remoteAddress, encrypted, proto, expected) => {
    const given = { socket: { remoteAddress, encrypted }, headers: { 'x-forwarded-proto': proto } };
    expect(resolveClientProto(given, PROXIES)).toBe(expected);
  });
});

@RoleRoute('generic')
@Controller()
class FixtureController {
  @Get(DISCOVERY_PATH)
  discovery() {
    return { found: true };
  }

  @Get('/_moneta/client/v1/users/id')
  id(@Req() req: FastifyRequest) {
    return { id: hooks.getRequestId(req) };
  }

  @Get('/_moneta/client/v1/users/fail')
  fail() {
    throw new Error('boom');
  }
}

@Module({ controllers: [FixtureController] })
class FixtureModule {}

async function start(server: Record<string, unknown> = {}, roles = false) {
  const config = monetaConfigSchema.parse({
    server: { server_name: 'example.com', ...server },
    storage: { driver: 'memory' },
  });
  return createApp({
    logger: new MonetaLogger({ level: 'debug', format: 'json', modules: {} }),
    modules: [
      ConfigModule.forRoot(config),
      RequestContextModule,
      FixtureModule,
      ...(roles ? buildRoleModules(config) : []),
    ],
  });
}

const ID_URL = '/_moneta/client/v1/users/id';

async function ask(server: Record<string, unknown>, headers: Record<string, string>) {
  const app = await start(server);
  const answer = await app.inject({ url: ID_URL, headers });
  await app.close();
  return answer;
}

afterEach(resetLogSink);

describe('request id', () => {
  it('echoes a well-formed header and hands it to the handler', async () => {
    const given = `trace ${'~'.repeat(58)}`;
    const answer = await ask({ request_id_header: 'X-Proxy-Id' }, { 'x-proxy-id': given });
    expect(answer.headers['x-request-id']).toBe(given);
    expect(answer.json()).toEqual({ id: given });
  });

  it.each(['a'.repeat(65), 'caf\u00e9', 'a\tb', ''])('replaces %j', async (given) => {
    const answer = await ask({ request_id_header: 'X-Request-Id' }, { 'x-request-id': given });
    expect(answer.headers['x-request-id']).toMatch(UUID);
    expect(answer.json()).toEqual({ id: answer.headers['x-request-id'] });
  });

  it('ignores what a client sends when no header is configured', async () => {
    const send = () => ask({}, { 'x-request-id': 'mine' });
    const [first, second] = [await send(), await send()];
    expect(first.headers['x-request-id']).toMatch(UUID);
    expect(second.headers['x-request-id']).not.toBe(first.headers['x-request-id']);
  });

  it('is in no log output', async () => {
    const sink = vi.fn<LogSink>();
    setLogSink(sink);
    const app = await start({ request_id_header: 'X-Request-Id' });
    sink.mockClear();
    const url = '/_moneta/client/v1/users/fail';
    const answer = await app.inject({ url, headers: { 'x-request-id': 'trace-me' } });
    expect(answer.headers['x-request-id']).toBe('trace-me');
    expect(sink).toHaveBeenCalled();
    expect(JSON.stringify(sink.mock.calls)).not.toContain('trace-me');
    await app.close();
  });

  it('cannot be read without the module', () => {
    expect(() => hooks.getRequestId({ raw: {} } as FastifyRequest)).toThrow('not loaded');
  });
});

describe('maintenance switch', () => {
  it('answers 503 to everything but health and discovery', async () => {
    expect(hooks.MAINTENANCE_EXEMPT).toEqual([HEALTH_PATH, DISCOVERY_PATH]);
    expect(Object.isFrozen(hooks.MAINTENANCE_EXEMPT)).toBe(true);
    const app = await start({ disabled: true, disabled_message: 'Back soon' }, true);
    for (const url of [HEALTH_PATH, `${HEALTH_PATH}?x=1`, DISCOVERY_PATH]) {
      expect((await app.inject(url)).statusCode).toBe(200);
      expect((await app.inject({ method: 'HEAD', url })).statusCode).toBe(200);
    }
    for (const url of [ID_URL, '/', '/nowhere', `${HEALTH_PATH}/`, `${HEALTH_PATH}/x`]) {
      const answer = await app.inject(url);
      expect(answer.statusCode).toBe(503);
      expect(answer.headers['retry-after']).toBe(String(hooks.MAINTENANCE_RETRY_AFTER_SECONDS));
      expect(answer.headers['x-request-id']).toMatch(UUID);
      expect(answer.json()).toEqual({
        error: { code: 'disabled', message: 'Back soon', retryable: true },
      });
    }
    expect((await app.inject({ method: 'POST', url: HEALTH_PATH })).statusCode).toBe(503);
    await app.close();
  });
});
