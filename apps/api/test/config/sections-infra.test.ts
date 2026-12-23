import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MAX_PULL_LIMIT, MAX_PUSH_RECORDS, MAX_RECORD_SIZE } from '../../src/config/ceilings.js';
import { configErrorFromZod } from '../../src/config/errors.js';
import * as limits from '../../src/config/sections/limits.js';
import * as rateLimits from '../../src/config/sections/rate-limits.js';
import * as redis from '../../src/config/sections/redis.js';
import * as storage from '../../src/config/sections/storage.js';

function failingKeys(schema: z.ZodType, input: unknown): string[] {
  const result = schema.safeParse(input);
  if (result.success) return [];
  return configErrorFromZod(result.error).issues.map((i) => i.key);
}

const postgres = { host: 'db', database: 'moneta', user: 'moneta', password: 'pw' };
const bucket = (per_second: number, burst_count: number) => ({ per_second, burst_count });

// name per_second burst_count, in the order of the table in docs/configuration.md
const BUCKETS = `global.per_ip 20 100, global.per_user 20 100, registration 0.17 3,
  registration_token_validity 0.1 5, login.address 0.003 5, login.account 0.003 5,
  login.failed_attempts 0.17 3, email_validation 0.003 5, password_reset 0.003 3,
  escrow_password_check 0.003 3, sync_push 5 50, sync_pull 10 100, messages_send 1 20,
  space_creation 0.016 10, invites.per_issuer 0.3 10, invites.per_receiver 0.003 5,
  invites.per_space 0.3 10, contact_requests.per_sender 0.01 10,
  contact_requests.per_receiver 0.003 5, username_lookup 0.1 20, key_queries 1 50,
  media_create 10 50, ephemeral_events 1 5, presence_updates 0.1 1, realtime_connections 0.1 5,
  reports 1 5`;

describe('rate_limits section', () => {
  it('fills every documented default', () => {
    const expected: Record<string, unknown> = {};
    for (const row of BUCKETS.split(',')) {
      const [name = '', perSecond, burst] = row.trim().split(' ');
      const [head = '', tail] = name.split('.');
      const value = bucket(Number(perSecond), Number(burst));
      expected[head] = tail ? { ...(expected[head] as object), [tail]: value } : value;
    }
    expect(rateLimits.rateLimitsSchema.parse(undefined)).toEqual({
      ...expected,
      federation: {
        window_size: 1000,
        sleep_limit: 10,
        sleep_delay: 500,
        reject_limit: 50,
        concurrent: 3,
      },
      exempt_ips: [],
      exempt_users: [],
    });
  });

  it('keeps given values and the default of the other bucket field', () => {
    const given = { exempt_ips: ['10.0.0.0/8'], exempt_users: ['u1'] };
    const input = { ...given, sync_push: { burst_count: 9 } };
    const parsed = rateLimits.rateLimitsSchema.parse(input);
    expect(parsed).toMatchObject({ ...given, sync_push: bucket(5, 9) });
  });
});

describe('limits section', () => {
  it('fills every documented default', () => {
    expect(limits.limitsSchema.parse(undefined)).toEqual({
      max_request_body: 2 * 1024 ** 2,
      max_record_size: 64 * 1024,
      max_records_per_push: MAX_PUSH_RECORDS,
      max_pull_page: MAX_PULL_LIMIT,
      max_ephemeral_size: 1024,
      max_spaces_per_user: 500,
      max_contacts_per_user: 2000,
      max_members_per_space: 6,
      inbox_message_ttl: 604_800_000,
      max_inbox_message_size: 65_536,
      max_inbox_messages_per_device: 1000,
      max_monthly_active_users: null,
      mau_trial_days: 0,
      mau_stats_only: false,
      mau_reserved_emails: [],
    });
  });
});

describe('limits.max_record_size', () => {
  it('accepts the protocol ceiling and rejects more', () => {
    const parsed = limits.limitsSchema.parse({ max_record_size: '64K' });
    expect(parsed.max_record_size).toBe(MAX_RECORD_SIZE);
    expect(MAX_RECORD_SIZE).toBe(65_536);
    const result = limits.limitsSchema.safeParse({ max_record_size: '65K' });
    expect(result.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['max_record_size']);
  });
});

describe('storage section', () => {
  it('fills the defaults around the documented minimum', () => {
    expect(storage.storageSchema.parse({ postgres })).toEqual({
      driver: 'postgres',
      postgres: {
        ...postgres,
        port: 5432,
        sslmode: null,
        ca_file: null,
        pool: { min: 5, max: 20 },
        statement_timeout: 30_000,
        read_replicas: [],
        role_credentials: {},
        citus: false,
      },
      migrations: {
        run_on_start: true,
        background: { batch_size: 100, batch_duration: 100, sleep: 1000 },
      },
    });
  });

  it('needs no postgres block for the memory driver', () => {
    expect(storage.storageSchema.parse({ driver: 'memory' }).postgres).toBeUndefined();
  });

  it('keeps replicas and role credentials', () => {
    const role_credentials = { sync: { user: 's', password: 'p' } };
    const parsed = storage.storageSchema.parse({
      postgres: { ...postgres, read_replicas: [postgres], role_credentials },
    });
    expect(parsed.postgres?.read_replicas[0]).toMatchObject({ host: 'db', port: 5432 });
    expect(parsed.postgres?.role_credentials).toEqual(role_credentials);
  });
});

describe('redis section', () => {
  const tcp = { kind: 'tcp', host: 'localhost', port: 6379 };

  it('fills every documented default', () => {
    expect(redis.redisSchema.parse(undefined)).toEqual({
      connection: tcp,
      username: null,
      password: null,
      db: 0,
      tls: false,
      ca_file: null,
      certificate_file: null,
      private_key_file: null,
    });
  });

  const socket = { kind: 'socket', path: '/r.sock' };

  it.each([
    [{ host: 'r' }, { ...tcp, host: 'r' }],
    [{ path: '/r.sock', host: 'r', port: 1 }, socket],
    [{ path: '/r.sock', cluster_nodes: ['a:1'] }, socket],
    [
      { cluster_nodes: ['a:1'], host: 'r' },
      { kind: 'cluster', nodes: ['a:1'] },
    ],
  ])('normalises %j to one connection form', (input, connection) => {
    const parsed = redis.redisSchema.parse(input);
    expect(parsed.connection).toEqual(connection);
    expect(parsed).not.toHaveProperty('host');
  });
});

const SCHEMAS = {
  rateLimits: rateLimits.rateLimitsSchema,
  limits: limits.limitsSchema,
  storage: storage.storageSchema,
  redis: redis.redisSchema,
} as const;

const pg = (over: object) => ({ postgres: { ...postgres, ...over } });

describe('failing input', () => {
  it.each([
    ['rateLimits', { registration: { per_second: 0 } }, 'registration.per_second'],
    ['rateLimits', { login: { account: { burst_count: 0 } } }, 'login.account.burst_count'],
    ['rateLimits', { federation: { window_size: '0s' } }, 'federation.window_size'],
    ['rateLimits', { exempt_ips: ['10.0.0.1'] }, 'exempt_ips.0'],
    ['rateLimits', { uploads: {} }, 'uploads'],
    ['limits', { max_pull_page: 501 }, 'max_pull_page'],
    ['limits', { max_records_per_push: 501 }, 'max_records_per_push'],
    ['limits', { max_members_per_space: 6 }, 'max_members_per_space'],
    ['storage', undefined, 'postgres'],
    ['storage', pg({ pool: { min: 21 } }), 'postgres.pool.min'],
    ['storage', pg({ read_replicas: [{}] }), 'postgres.read_replicas.0.host'],
    ['storage', pg({ role_credentials: { all: {} } }), 'postgres.role_credentials.all'],
    ['storage', pg({ x: 1 }), 'postgres.x'],
    ['redis', { port: 0 }, 'port'],
    ['redis', { path: '' }, 'path'],
    ['redis', { sentinel: [] }, 'sentinel'],
  ] as const)('%s rejects %j at %s', (section, input, key) => {
    expect(failingKeys(SCHEMAS[section], input)).toContain(key);
  });
});

function secretKeys(node: z.core.JSONSchema.BaseSchema, path: string): string[] {
  const own = Object.entries(node.properties ?? {}).flatMap(([key, child]) =>
    /(^|_)(secret|password|key)$/.test(key)
      ? [`${path}.${key}`]
      : secretKeys(child as z.core.JSONSchema.BaseSchema, `${path}.${key}`),
  );
  const nested = [
    [node.items, `${path}[]`],
    [node.additionalProperties, `${path}.*`],
    ...(node.anyOf ?? []).map((option) => [option, path]),
  ] as const;
  for (const [child, at] of nested) {
    if (typeof child === 'object') own.push(...secretKeys(child as typeof node, at as string));
  }
  return own;
}

describe('secretPaths', () => {
  it.each([
    ['rate_limits', rateLimits.rateLimitsSchema, rateLimits.secretPaths],
    ['limits', limits.limitsSchema, limits.secretPaths],
    ['storage', storage.storageSchema, storage.secretPaths],
    ['redis', redis.redisSchema, redis.secretPaths],
  ])('lists every secret key of %s', (name, schema, secretPaths) => {
    const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
    expect(secretKeys(json, name).sort()).toEqual([...secretPaths].sort());
  });
});
