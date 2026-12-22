import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/index.js';
import { EXAMPLE, fixture, prepare } from './fixtures/files.js';

const minimal = fixture('minimal.yaml');

describe('moneta.example.yaml', () => {
  it('names only relative secret files', async () => {
    const text = await readFile(EXAMPLE, 'utf8');
    const values = [...text.matchAll(/^\s*\w+_path: (.*)$/gm)].map((match) => match[1]);
    expect(values).toHaveLength(4);
    for (const value of values) expect(value).toMatch(/^secrets\//);
  });

  it('loads, with the documented defaults for omitted keys', async ({ onTestFinished }) => {
    const { paths } = await prepare([EXAMPLE], onTestFinished);
    expect(await loadConfig(paths)).toMatchObject({
      instance: { name: 'main', roles: ['all'], listen: { port: 8080 } },
      registration: { shared_secret: 'registration_shared_secret-value' },
      usernames: { min_length: 3, max_length: 32, allow_change: true },
      sessions: { websocket_ticket_lifetime: 30_000 },
      storage: { postgres: { port: 5432, password: 'db_password-value' } },
      media: { s3: { secret_access_key: 's3_secret_access_key-value' } },
      email: { smtp_port: 25, smtp_password: 'smtp_password-value', app_name: 'Moneta' },
      limits: { max_record_size: 65_536, max_records_per_push: 500 },
      ephemeral: { enabled: true, max_age: 10_000 },
      caches: { global_factor: 1 },
      admin: { api_enabled: true },
      tasks_concurrency: 5,
    });
  });
});

describe('loadConfig', () => {
  it('merges files in order, the instance file last', async ({ onTestFinished }) => {
    const sources = [EXAMPLE, fixture('instance.yaml')];
    const { paths } = await prepare(sources, onTestFinished);
    expect(await loadConfig(paths)).toMatchObject({
      instance: { name: 'sync-1', roles: ['sync'] },
      limits: { max_request_body: 4 * 1024 ** 2, max_monthly_active_users: null },
    });
    const reversed = await loadConfig([...paths].reverse());
    expect(reversed.limits.max_request_body).toBe(2 * 1024 ** 2);
  });

  it.for([
    ['memory-split-roles.yaml', 'storage.driver'],
    ['verification-without-email.yaml', 'email.from'],
  ])('rejects %s naming %s', async ([name = '', key = ''], { onTestFinished }) => {
    const { paths } = await prepare([minimal, fixture(name)], onTestFinished);
    await expect(loadConfig(paths)).rejects.toMatchObject({ issues: [{ key }] });
  });

  it('reads every declared secret, nested arrays and records included', async ({
    onTestFinished,
  }) => {
    const { paths } = await prepare([minimal, fixture('all-secrets.yaml')], onTestFinished);
    expect(await loadConfig(paths)).toMatchObject({
      storage: {
        postgres: {
          password: 'db_password-value',
          read_replicas: [{ password: 'replica-value' }],
          role_credentials: { sync: { password: 'role-value' } },
        },
      },
      redis: { password: 'redis-value' },
      media: { s3: { secret_access_key: 's3-value' } },
      email: { smtp_password: 'smtp-value' },
      registration: { shared_secret: 'shared-value', captcha: { secret: 'captcha-value' } },
      sso: { browser_providers: [{ client_secret: 'sso-value' }] },
    });
  });

  it('fails on a missing secret file, naming the key', async ({ onTestFinished }) => {
    const { paths, dir } = await prepare([minimal], onTestFinished);
    await unlink(join(dir, 'db_password'));
    await expect(loadConfig(paths)).rejects.toThrow('storage.postgres.password_path');
  });

  it('fails without repeating a secret it has read', async ({ onTestFinished }) => {
    const { paths, dir } = await prepare([minimal], onTestFinished);
    const extra = join(dir, 'extra.yaml');
    await writeFile(extra, 'unknown_section: {}\n');
    const error: unknown = await loadConfig([...paths, extra]).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ConfigError);
    expect(String(error)).toContain('unknown_section: unknown key');
    expect(String(error)).not.toContain('db_password-value');
  });

  it('fails on a missing config file and on no files at all', async () => {
    await expect(loadConfig(['/nonexistent/moneta.yaml'])).rejects.toThrow('ENOENT');
    await expect(loadConfig([])).rejects.toBeInstanceOf(ConfigError);
  });
});
