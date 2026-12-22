import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { configErrorFromZod } from '../../src/config/errors.js';
import { resolveSecretPaths } from '../../src/config/secrets.js';
import * as admin from '../../src/config/sections/admin.js';
import * as caches from '../../src/config/sections/caches.js';
import * as federation from '../../src/config/sections/federation.js';
import * as media from '../../src/config/sections/media.js';
import * as observability from '../../src/config/sections/observability.js';
import * as presence from '../../src/config/sections/presence.js';
import * as push from '../../src/config/sections/push.js';
import * as retention from '../../src/config/sections/retention.js';

const DAY = 86_400_000;

function failingKeys(schema: z.ZodType, input: unknown): string[] {
  const result = schema.safeParse(input);
  if (result.success) return [];
  return configErrorFromZod(result.error).issues.map((i) => i.key);
}

const location = { endpoint: 'https://s3.example.com', bucket: 'moneta-media', region: 'auto' };
const credentials = { access_key_id: 'id', secret_access_key: 'secret' };
const s3 = { ...location, ...credentials };

const sections = {
  media: media.mediaSchema,
  presence: presence.presenceSchema,
  ephemeral: presence.ephemeralSchema,
  push: push.pushSchema,
  federation: federation.federationSchema,
  retention: retention.retentionSchema,
  observability: observability.observabilitySchema,
  caches: caches.cachesSchema,
  admin: admin.adminSchema,
};

describe('documented defaults', () => {
  const defaults: Record<keyof typeof sections, unknown> = {
    media: {
      driver: 'local',
      local: { path: '/data/media' },
      presign_lifetime: 300_000,
      max_upload_size: 50 * 1024 ** 2,
      quota_per_user: 1024 ** 3,
      upload_limits: [],
      max_pending_uploads: 5,
      unused_upload_expiry: DAY,
      download_rate: null,
    },
    presence: {
      enabled: true,
      idle_timeout: 300_000,
      offline_timeout: 90_000,
      last_active_granularity: 300_000,
      max_subscriptions: 200,
    },
    ephemeral: { enabled: true, max_age: 10_000 },
    push: {
      enabled: true,
      jitter_delay: 0,
      timeout: 10_000,
      retry: { max_attempts: 5, backoff: 30_000 },
    },
    federation: {
      client_timeout: 60_000,
      retry: { min_interval: 600_000, max_interval: 7 * DAY, multiplier: 2 },
      tls: { minimum_version: '1.2', custom_ca_files: [] },
      allow_username_lookup: true,
    },
    retention: {
      tombstone_purge_after: 90 * DAY,
      client_ip_max_age: 28 * DAY,
      audit_log_max_age: 365 * DAY,
      outbox_max_age: 7 * DAY,
      deleted_account_grace: 30 * DAY,
    },
    observability: {
      logging: { level: 'info', format: 'json', modules: {} },
      metrics: { enabled: false, listen: { port: 9090, bind: '127.0.0.1' } },
      tracing: { enabled: false, endpoint: null, sample_rate: 0.01 },
      error_reporting: { dsn: null, environment: null },
    },
    caches: { global_factor: 1, per_cache: {}, entry_ttl: 1_800_000 },
    admin: { api_enabled: true, allowed_ips: [] },
  };

  it.each(Object.entries(sections))('%s', (name, schema) => {
    const expected = defaults[name as keyof typeof sections];
    expect(schema.parse({})).toEqual(expected);
    expect(schema.parse(undefined)).toEqual(expected);
  });

  it.each(Object.entries(sections))('%s rejects an unknown key', (_name, schema) => {
    expect(failingKeys(schema, { surprise: 1 })).toEqual(['surprise']);
  });
});

describe('media section', () => {
  it('accepts the s3 driver with its block', () => {
    expect(media.mediaSchema.parse({ driver: 's3', s3 }).s3).toEqual({
      ...s3,
      force_path_style: false,
    });
  });

  it('requires the s3 block for the s3 driver', () => {
    expect(failingKeys(media.mediaSchema, { driver: 's3' })).toEqual(['s3']);
  });

  it('parses sizes, extra limits and no quota', () => {
    const parsed = media.mediaSchema.parse({
      quota_per_user: null,
      upload_limits: [{ period: '1d', max_size: '500M' }],
      download_rate: { per_second: '87K', burst: '500M' },
    });
    expect(parsed.quota_per_user).toBeNull();
    expect(parsed.upload_limits).toEqual([{ period: DAY, max_size: 500 * 1024 ** 2 }]);
    expect(parsed.download_rate).toEqual({ per_second: 87 * 1024, burst: 500 * 1024 ** 2 });
  });
});

describe('other values', () => {
  it('interval parses its fallback and rejects zero', () => {
    expect(presence.interval('5m').parse(undefined)).toBe(300_000);
    expect(presence.interval('5m').safeParse('0s').success).toBe(false);
  });

  it.each([1.2, 1.3, '1.3'])('accepts TLS version %j', (version) => {
    const parsed = federation.federationSchema.parse({ tls: { minimum_version: version } });
    expect(parsed.tls.minimum_version).toBe(String(version));
  });

  it('keeps client IPs when the age is null', () => {
    const parsed = retention.retentionSchema.parse({ client_ip_max_age: null });
    expect(parsed.client_ip_max_age).toBeNull();
  });

  it('maps modules to levels and keeps the metrics bind default', () => {
    const parsed = observability.observabilitySchema.parse({
      logging: { modules: { sync: 'debug' } },
      metrics: { listen: { port: 1 } },
    });
    expect(parsed.logging.modules).toEqual({ sync: 'debug' });
    expect(parsed.metrics.listen).toEqual({ port: 1, bind: '127.0.0.1' });
  });
});

describe('rejected values', () => {
  it.each<[keyof typeof sections, object, string]>([
    ['media', { driver: 'ftp' }, 'driver'],
    ['media', { driver: 's3' }, 's3'],
    ['media', { max_upload_size: 50 }, 'max_upload_size'],
    ['media', { max_upload_size: '0M' }, 'max_upload_size'],
    ['media', { presign_lifetime: '0s' }, 'presign_lifetime'],
    ['media', { max_pending_uploads: 0 }, 'max_pending_uploads'],
    ['media', { driver: 's3', s3: { ...s3, endpoint: 's3.example.com' } }, 's3.endpoint'],
    [
      'media',
      { driver: 's3', s3: { ...credentials, endpoint: s3.endpoint, region: 'auto' } },
      's3.bucket',
    ],
    ['media', { s3: { ...location, secret_access_key: 'secret' } }, 's3.access_key_id'],
    ['media', { s3: { ...location, access_key_id: 'id' } }, 's3.secret_access_key'],
    ['media', { s3: { ...s3, access_key_id: '' } }, 's3.access_key_id'],
    ['media', { s3: { ...s3, secret_access_key: null } }, 's3.secret_access_key'],
    ['media', { local: { dir: '/x' } }, 'local.dir'],
    ['presence', { offline_timeout: '0s' }, 'offline_timeout'],
    ['presence', { max_subscriptions: 0 }, 'max_subscriptions'],
    ['ephemeral', { max_age: 'soon' }, 'max_age'],
    ['push', { include_content: true }, 'include_content'],
    ['push', { payload: true }, 'payload'],
    ['push', { retry: { max_attempts: 0 } }, 'retry.max_attempts'],
    ['push', { timeout: '0s' }, 'timeout'],
    ['federation', { tls: { minimum_version: 1.1 } }, 'tls.minimum_version'],
    ['federation', { retry: { multiplier: 0.5 } }, 'retry.multiplier'],
    ['retention', { tombstone_purge_after: '89d' }, 'tombstone_purge_after'],
    ['retention', { tombstone_purge_after: 'infinity' }, 'tombstone_purge_after'],
    ['observability', { logging: { format: 'xml' } }, 'logging.format'],
    ['observability', { logging: { modules: { sync: 'loud' } } }, 'logging.modules.sync'],
    ['observability', { metrics: { listen: { bind: 'localhost' } } }, 'metrics.listen.bind'],
    ['observability', { tracing: { sample_rate: 2 } }, 'tracing.sample_rate'],
    ['observability', { error_reporting: { dsn: 'nope' } }, 'error_reporting.dsn'],
    ['caches', { global_factor: 0 }, 'global_factor'],
    ['caches', { per_cache: { device_certs: -1 } }, 'per_cache.device_certs'],
    ['caches', { entry_ttl: '0s' }, 'entry_ttl'],
    ['admin', { allowed_ips: ['10.0.0.1'] }, 'allowed_ips.0'],
  ])('%s: %j', (name, input, key) => {
    expect(failingKeys(sections[name], input)).toEqual([key]);
  });
});

/** Dotted paths of every property in a JSON schema, in the notation of `secretPaths`. */
function keyPaths(node: unknown, trail: string): string[] {
  if (typeof node !== 'object' || node === null) return [];
  return Object.entries(node).flatMap(([key, child]: [string, unknown]) => {
    if (key === 'items') return keyPaths(child, `${trail}[]`);
    if (key === 'additionalProperties') return keyPaths(child, `${trail}.*`);
    if (key !== 'properties') return keyPaths(child, trail);
    return Object.entries(child as object).flatMap(([name, value]) => [
      `${trail}.${name}`,
      ...keyPaths(value, `${trail}.${name}`),
    ]);
  });
}

describe('secretPaths', () => {
  const modules = { admin, caches, federation, media, observability, presence, push, retention };
  const declared = Object.values(modules).flatMap((section) => section.secretPaths);

  it('lists every secret key of these schemas', () => {
    const secrets = Object.entries(sections)
      .flatMap(([name, schema]) => keyPaths(z.toJSONSchema(schema, { io: 'input' }), name))
      .filter((path) => /_(secret|password|key)$/.test(path));
    expect(secrets).toEqual(declared);
  });

  it('resolves a _path key into the schema', async () => {
    const raw = {
      media: {
        driver: 's3',
        s3: { ...location, access_key_id: 'id', secret_access_key_path: import.meta.filename },
      },
    };
    const resolved = await resolveSecretPaths(raw, declared);
    expect(media.mediaSchema.parse(resolved.media).s3?.secret_access_key).toContain('secretPaths');
  });
});
