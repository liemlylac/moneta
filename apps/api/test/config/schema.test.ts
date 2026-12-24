import { describe, expect, it } from 'vitest';
import { configErrorFromZod } from '../../src/config/errors.js';
import { monetaConfigSchema, secretPaths } from '../../src/config/schema.js';

const server = { server_name: 'example.com' };
const postgres = { host: 'db', database: 'moneta', user: 'moneta', password: 'hunter2' };
const base = { server, storage: { postgres } };

function issues(input: object) {
  const result = monetaConfigSchema.safeParse(input);
  return result.success ? [] : configErrorFromZod(result.error).issues;
}
const keys = (input: object) => issues(input).map((i) => i.key);

describe('monetaConfigSchema', () => {
  it('fills every section from a minimal config', () => {
    const config = monetaConfigSchema.parse(base);
    expect(Object.keys(config).sort()).toEqual(Object.keys(monetaConfigSchema.shape).sort());
    expect(config).toMatchObject({
      instance: { roles: ['all'] },
      registration: { enabled: false },
      presence: { enabled: true },
      ephemeral: { enabled: true },
      tasks_concurrency: 5,
      cors: { allowed_origins: [] },
    });
  });

  it('fails with the name of an unknown top-level key', () => {
    expect(issues({ ...base, telemetry: {} })).toEqual([
      { key: 'telemetry', reason: 'unknown key' },
    ]);
  });

  it('reports missing required sections and unknown nested keys', () => {
    expect(keys({})).toEqual(['server', 'storage.postgres']);
    expect(keys({ ...base, cors: { origin: 'x' } })).toEqual(['cors.origin']);
  });

  it('allows memory storage only for the roles [all]', () => {
    const storage = { driver: 'memory' };
    expect(keys({ server, storage })).toEqual([]);
    expect(keys({ server, storage, instance: { roles: ['all'] } })).toEqual([]);
    for (const roles of [['sync'], ['all', 'sync'], ['generic', 'background']]) {
      expect(keys({ server, storage, instance: { roles } })).toEqual(['storage.driver']);
    }
  });

  it('needs email only for enabled registration with email verification', () => {
    const registration = { enabled: true };
    const email = { from: 'noreply@example.com' };
    const [issue] = issues({ ...base, registration });
    expect(issue?.key).toBe('email.from');
    expect(issue?.reason).toContain('registration.requires_email_verification');
    expect(keys({ ...base, registration, email })).toEqual([]);
    const unverified = { requires_email_verification: false, hide_email_in_use: false };
    expect(keys({ ...base, registration: { ...registration, ...unverified } })).toEqual([]);
  });

  it('allows enabled native SSO without client ids', () => {
    const provider = { enabled: true, client_ids: [] };
    expect(keys({ ...base, sso: { native: { google: provider, apple: provider } } })).toEqual([]);
  });

  it('never puts a secret value in an issue', () => {
    const storage = { postgres: { ...postgres, port: 'hunter2', sslmode: 'hunter2' } };
    const found = issues({ server, storage, redis: { password: ['hunter2'] } });
    expect(found).toHaveLength(3);
    expect(JSON.stringify(found)).not.toContain('hunter2');
  });
});

it('combines the secret paths of every section', () => {
  expect([...secretPaths].sort()).toEqual([
    'email.smtp_password',
    'media.s3.secret_access_key',
    'redis.password',
    'registration.captcha.secret',
    'registration.shared_secret',
    'sso.browser_providers[].client_secret',
    'storage.postgres.password',
    'storage.postgres.read_replicas[].password',
    'storage.postgres.role_credentials.*.password',
  ]);
});
