import { BlockList } from 'node:net';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { configErrorFromZod } from '../../src/config/errors.js';
import * as instance from '../../src/config/sections/instance.js';
import * as outbound from '../../src/config/sections/outbound.js';
import * as server from '../../src/config/sections/server.js';
import * as tasks from '../../src/config/sections/tasks.js';

function failingKeys(schema: z.ZodType, input: unknown): string[] {
  const result = schema.safeParse(input);
  if (result.success) return [];
  return configErrorFromZod(result.error).issues.map((i) => i.key);
}

const named = (server_name: string) => server.serverSchema.parse({ server_name }).server_name;

describe('canonicalHost', () => {
  it.each([
    ['Example.COM', 'example.com'],
    ['example.com:443', 'example.com'],
    ['example.com:0443', 'example.com'],
    ['example.com:8448', 'example.com:8448'],
    ['bücher.example', 'xn--bcher-kva.example'],
    ['localhost:8080', 'localhost:8080'],
    ['127.0.0.1', '127.0.0.1'],
  ])('canonicalises %s', (input, output) => {
    expect(server.canonicalHost(input)).toBe(output);
  });

  it.each([
    '',
    'https://example.com',
    'example.com/',
    'example.com/path',
    'user@example.com',
    'user:pw@example.com',
    'example.com?q',
    'example.com#f',
    'ex%61mple.com',
    'exa mple.com',
    'example.com\n',
    'example.com\\x',
    'example.com:',
    'example.com:0',
    'example.com:65536',
    'example.com:x',
    'example..com',
    '.example.com',
    'example.com.',
    '-example.com',
    'ex_ample.com',
    '[::1]',
    '2024',
    '1.2.3',
    '0x7f.1',
  ])('rejects %j', (input) => {
    expect(server.canonicalHost(input)).toBeNull();
  });
});

describe('server section', () => {
  it('fills the documented defaults', () => {
    expect(server.serverSchema.parse({ server_name: 'Example.COM' })).toEqual({
      server_name: 'example.com',
      public_base_url: 'https://example.com',
      web_client_url: null,
      serve_discovery: true,
      discovery_extra: {},
      admin_contact: null,
      disabled: false,
      disabled_message: 'This server is temporarily unavailable.',
      signing_key_path: '/data/signing.key',
      old_signing_keys: {},
      trusted_proxies: [],
      request_id_header: null,
    });
    expect(named('example.com:443')).toBe('example.com');
  });

  it('keeps given values', () => {
    const input = {
      server_name: 'example.com',
      public_base_url: 'https://api.example.com/moneta',
      web_client_url: 'http://localhost:5173',
      serve_discovery: false,
      discovery_extra: { support: 'x' },
      admin_contact: 'mailto:a@example.com',
      disabled: true,
      disabled_message: 'later',
      signing_key_path: '/k',
      old_signing_keys: { 'ed25519:a': { key: 'abc', expired_at: '2026-01-01T00:00:00Z' } },
      trusted_proxies: ['10.0.0.0/8'],
      request_id_header: 'X-Request-Id',
    };
    expect(server.serverSchema.parse(input)).toEqual(input);
  });

  it.each([
    [{}, 'server_name'],
    [{ server_name: 'https://example.com' }, 'server_name'],
    [{ public_base_url: 'http://example.com' }, 'public_base_url'],
    [{ public_base_url: 'example.com' }, 'public_base_url'],
    [{ web_client_url: 'ftp://example.com' }, 'web_client_url'],
    [{ trusted_proxies: ['10.0.0.1'] }, 'trusted_proxies.0'],
    [{ request_id_header: 'a b' }, 'request_id_header'],
    [{ old_signing_keys: { k: { key: 'a' } } }, 'old_signing_keys.k.expired_at'],
    [{ surprise: 1 }, 'surprise'],
  ])('rejects %j at %s', (input, key) => {
    const base = key === 'server_name' ? {} : { server_name: 'example.com' };
    expect(failingKeys(server.serverSchema, { ...base, ...input })).toContain(key);
  });
});

describe('instance section', () => {
  it('fills the documented defaults when absent', () => {
    expect(instance.instanceSchema.parse(undefined)).toEqual({
      name: 'main',
      roles: ['all'],
      listen: { port: 8080, bind: ['0.0.0.0'], path: null, mode: '0660' },
      heartbeat_interval: 10_000,
    });
  });

  it('keeps given values', () => {
    const parsed = instance.instanceSchema.parse({
      name: 'sync-3',
      roles: ['sync', 'federation_sender'],
      listen: { port: 8081, bind: ['::1'], path: '/run/m.sock', mode: '600' },
      heartbeat_interval: '5s',
      logging: { level: 'debug', format: 'text', modules: { sync: 'warn' } },
    });
    expect(parsed.roles).toEqual(['sync', 'federation_sender']);
    expect(parsed.heartbeat_interval).toBe(5000);
    expect(parsed.logging).toEqual({ level: 'debug', format: 'text', modules: { sync: 'warn' } });
  });

  it.each([
    [{ name: '' }, 'name'],
    [{ roles: [] }, 'roles'],
    [{ roles: ['admin'] }, 'roles.0'],
    [{ listen: { port: 0 } }, 'listen.port'],
    [{ listen: { bind: ['localhost'] } }, 'listen.bind.0'],
    [{ listen: { mode: 660 } }, 'listen.mode'],
    [{ listen: { mode: '0999' } }, 'listen.mode'],
    [{ listen: { x: 1 } }, 'listen.x'],
    [{ heartbeat_interval: '0s' }, 'heartbeat_interval'],
    [{ heartbeat_interval: 'infinity' }, 'heartbeat_interval'],
    [{ logging: { level: 'trace' } }, 'logging.level'],
    [{ logging: { x: 1 } }, 'logging.x'],
    [{ surprise: 1 }, 'surprise'],
  ])('rejects %j at %s', (input, key) => {
    expect(failingKeys(instance.instanceSchema, input)).toContain(key);
  });
});

describe('outbound section', () => {
  const off = { allow: [], allow_private_networks: [], timeout: 10_000 };

  it('fills defaults with every purpose off', () => {
    expect(outbound.outboundSchema.parse(undefined)).toEqual({
      pusher: off,
      federation: off,
      sso: off,
      captcha: off,
      error_reporting: off,
      proxy: null,
      blocked_ip_ranges: [...outbound.BUILTIN_BLOCKED_IP_RANGES],
    });
  });

  it('canonicalises allow entries and reads the proxy', () => {
    const parsed = outbound.outboundSchema.parse({
      pusher: { allow: ['Push.Example.COM:443', '*.Example.com:8448', '*'], timeout: '2s' },
      proxy: { https: 'http://proxy:3128' },
    });
    expect(parsed.pusher.allow).toEqual(['push.example.com', '*.example.com:8448', '*']);
    expect(parsed.pusher.timeout).toBe(2000);
    expect(parsed.proxy).toEqual({ https: 'http://proxy:3128', no_proxy: [] });
  });

  it('only ever adds blocked ranges', () => {
    const builtin = outbound.BUILTIN_BLOCKED_IP_RANGES;
    for (const extra of [[], ['8.8.8.0/24'], ['127.0.0.0/8']]) {
      const ranges = outbound.outboundSchema.parse({ blocked_ip_ranges: extra }).blocked_ip_ranges;
      expect(ranges).toEqual([...new Set([...builtin, ...extra])]);
    }
  });

  it('blocks non-public addresses and not public ones', () => {
    const list = new BlockList();
    for (const range of outbound.BUILTIN_BLOCKED_IP_RANGES) {
      const [address = '', prefix] = range.split('/');
      list.addSubnet(address, Number(prefix), address.includes(':') ? 'ipv6' : 'ipv4');
    }
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.1.1', '169.254.169.254']) {
      expect(list.check(ip)).toBe(true);
    }
    for (const ip of ['100.64.0.1', '224.0.0.1', '203.0.113.5', '0.0.0.0']) {
      expect(list.check(ip)).toBe(true);
    }
    for (const ip of ['::1', '::', 'fe80::1', 'fd00::1', 'ff02::1', '2001:db8::1']) {
      expect(list.check(ip, 'ipv6')).toBe(true);
    }
    expect(list.check('8.8.8.8')).toBe(false);
    expect(list.check('2606:4700::1111', 'ipv6')).toBe(false);
    expect(Object.isFrozen(outbound.BUILTIN_BLOCKED_IP_RANGES)).toBe(true);
  });

  it.each([
    [{ pusher: { allow: ['https://x.example'] } }, 'pusher.allow.0'],
    [{ sso: { allow: ['*.'] } }, 'sso.allow.0'],
    [{ sso: { allow: ['a.*.example'] } }, 'sso.allow.0'],
    [{ federation: { allow_private_networks: ['lan'] } }, 'federation.allow_private_networks.0'],
    [{ captcha: { timeout: '0s' } }, 'captcha.timeout'],
    [{ captcha: { x: 1 } }, 'captcha.x'],
    [{ email: {} }, 'email'],
    [{ proxy: { https: 'socks://p' } }, 'proxy.https'],
    [{ proxy: { https: 'http://p', x: 1 } }, 'proxy.x'],
    [{ blocked_ip_ranges: ['all'] }, 'blocked_ip_ranges.0'],
  ])('rejects %j at %s', (input, key) => {
    expect(failingKeys(outbound.outboundSchema, input)).toContain(key);
  });
});

describe('tasks and cors sections', () => {
  it('fills defaults', () => {
    expect(tasks.tasksSchema.parse(undefined)).toEqual({});
    expect(tasks.tasksConcurrencySchema.parse(undefined)).toBe(5);
    expect(tasks.corsSchema.parse(undefined)).toEqual({ allowed_origins: [] });
  });

  it('keeps given values', () => {
    const map = {
      push_delivery: ['a', 'b'],
      outbox: ['a'],
      email: ['a'],
      tombstone_purge: ['a'],
      quota_recount: ['a'],
      media_purge: ['a'],
      federation_send: ['a'],
    };
    expect(tasks.tasksSchema.parse(map)).toEqual(map);
    const cors = { allowed_origins: ['https://app.example.com'] };
    expect(tasks.corsSchema.parse(cors)).toEqual(cors);
    expect(tasks.tasksConcurrencySchema.parse(2)).toBe(2);
  });

  it('rejects bad input', () => {
    expect(failingKeys(tasks.tasksSchema, { pushdelivery: ['a'] })).toEqual(['pushdelivery']);
    expect(failingKeys(tasks.tasksSchema, { email: 'a' })).toEqual(['email']);
    expect(failingKeys(tasks.tasksSchema, { email: [''] })).toEqual(['email.0']);
    expect(failingKeys(tasks.tasksConcurrencySchema, 0)).toEqual(['(root)']);
    expect(failingKeys(tasks.tasksConcurrencySchema, 1.5)).toEqual(['(root)']);
    expect(failingKeys(tasks.corsSchema, { origins: [] })).toEqual(['origins']);
    expect(failingKeys(tasks.corsSchema, { allowed_origins: [''] })).toEqual(['allowed_origins.0']);
  });
});

describe('secret path declarations', () => {
  it('leaves signing_key_path and opaque_server_setup_path to the server', () => {
    const all = [server, instance, outbound, tasks].flatMap((section) => section.secretPaths);
    expect(all).toEqual([]);
  });
});
