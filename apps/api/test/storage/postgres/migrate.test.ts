import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clientConfig,
  distributions,
  runMigrations,
} from '../../../src/storage/postgres/migrate.js';
import { shardKeys } from '../../../src/storage/postgres/schema/index.js';
import { createDatabase, dropDatabase, query, testStorage } from './test-config.js';

const config = (database: string, postgres = {}, migrations = {}) => {
  const storage = testStorage(database, postgres);
  return { postgres: storage.postgres!, migrations: { ...storage.migrations, ...migrations } };
};

const tables = async (database: string) => {
  const rows = await query<{ tablename: string }>(
    database,
    "select tablename from pg_tables where schemaname = 'public'",
  );
  return rows.map((row) => row.tablename).sort();
};
const applied = async (database: string) =>
  (await query(database, 'select hash from drizzle.__drizzle_migrations')).length;

describe('runMigrations', () => {
  let database: string;
  beforeEach(async () => {
    database = await createDatabase();
  });
  afterEach(async () => {
    await dropDatabase(database);
  });

  it('creates every table, and nothing more when run again', async () => {
    expect(await runMigrations(config(database), true)).toBe(true);
    expect(await tables(database)).toEqual(Object.keys(shardKeys).sort());
    expect(await runMigrations(config(database), true)).toBe(true);
    expect(await applied(database)).toBe(1);
  });

  it('applies one set when two instances start at once', async () => {
    const runners = [1, 2].map(() => runMigrations(config(database), true));
    expect(await Promise.all(runners)).toEqual([true, true]);
    expect(await applied(database)).toBe(1);
  });

  it.each([
    ['the instance may not migrate', false, {}],
    ['run_on_start is off', true, { run_on_start: false }],
  ])('does not connect when %s', async (_, mayMigrate, migrations) => {
    const unreachable = config(database, { port: 1 }, migrations);
    expect(await runMigrations(unreachable, mayMigrate)).toBe(false);
  });

  it('rejects when Postgres is unreachable', async () => {
    await expect(runMigrations(config(database, { port: 1 }), true)).rejects.toThrow(
      'ECONNREFUSED',
    );
  });

  it('asks Citus to distribute only when citus is set, failing without the extension', async () => {
    await expect(runMigrations(config(database, { citus: true }), true)).rejects.toThrow(
      'pg_dist_partition',
    );
    // The lock went with the failed connection.
    expect(await runMigrations(config(database), true)).toBe(true);
  });
});

describe('distributions', () => {
  it('distributes the colocation roots first and skips the tables already done', () => {
    const shards = { notes_a: 'user_id', users: 'user_id', names: 'name', meta: null, done: null };
    const calls = distributions(shards, new Set(['done']));
    expect(calls.map((call) => call.values)).toEqual([
      ['users', 'user_id', 'none'],
      ['notes_a', 'user_id', 'users'],
      ['names', 'name', 'none'],
      ['meta'],
    ]);
    expect(calls.at(-1)?.query).toContain('create_reference_table');
  });
});

describe('clientConfig', () => {
  const ssl = async (postgres: object) => (await clientConfig(config('x', postgres).postgres)).ssl;

  it('uses no TLS unless sslmode asks for it', async () => {
    expect(await ssl({})).toBe(false);
    expect(await ssl({ sslmode: 'disable' })).toBe(false);
  });

  it('maps the TLS modes and reads ca_file', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'moneta-ca-'));
    const ca_file = join(folder, 'ca.pem');
    await writeFile(ca_file, 'CA');
    expect(await ssl({ sslmode: 'require' })).toEqual({ rejectUnauthorized: false });
    expect(await ssl({ sslmode: 'verify-full', ca_file })).toEqual({ ca: 'CA' });
    expect(await ssl({ sslmode: 'verify-ca', ca_file })).toMatchObject({ ca: 'CA' });
    await rm(folder, { recursive: true });
  });

  it.each(['allow', 'prefer'])('refuses sslmode %s', async (sslmode) => {
    await expect(ssl({ sslmode })).rejects.toThrow('not supported');
  });

  it('rejects a ca_file that cannot be read', async () => {
    await expect(ssl({ sslmode: 'verify-full', ca_file: '/no/such/ca' })).rejects.toThrow('ENOENT');
  });
});
