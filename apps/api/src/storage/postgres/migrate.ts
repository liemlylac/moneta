import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import type { StorageConfig } from '../../config/sections/storage.js';
import { shardKeys, type ShardKeys } from './schema/index.js';

export type PostgresConfig = NonNullable<StorageConfig['postgres']>;

const migrationsFolder = fileURLToPath(new URL('../../../drizzle', import.meta.url));

// The table each shard group is colocated with.
const colocationRoots: Record<string, string> = { space_id: 'spaces', user_id: 'users' };

async function tls({ sslmode, ca_file }: PostgresConfig): Promise<pg.ClientConfig['ssl']> {
  if (sslmode === null || sslmode === 'disable') return false;
  // node-postgres cannot fall back between TLS and plain text.
  if (sslmode === 'allow' || sslmode === 'prefer') {
    throw new Error(`storage.postgres.sslmode "${sslmode}" is not supported`);
  }
  const ca = ca_file === null ? {} : { ca: await readFile(ca_file, 'utf8') };
  if (sslmode === 'require') return { ...ca, rejectUnauthorized: false };
  if (sslmode === 'verify-ca') return { ...ca, checkServerIdentity: () => undefined };
  return ca;
}

export async function clientConfig(postgres: PostgresConfig): Promise<pg.ClientConfig> {
  const { host, port, database, user, password } = postgres;
  return { host, port, database, user, password, ssl: await tls(postgres) };
}

export type Distribution = { query: string; values: string[] };

/** The Citus calls for the tables not yet distributed, colocation roots first. */
export function distributions(shards: ShardKeys, done: ReadonlySet<string>): Distribution[] {
  const isRoot = (table: string) => Object.values(colocationRoots).includes(table);
  return Object.entries(shards)
    .filter(([table]) => !done.has(table))
    .sort(([a], [b]) => Number(isRoot(b)) - Number(isRoot(a)))
    .map(([table, key]) => {
      if (key === null) return { query: 'select create_reference_table($1)', values: [table] };
      const root = colocationRoots[key];
      return {
        query: 'select create_distributed_table($1, $2, colocate_with => $3)',
        values: [table, key, root === undefined || root === table ? 'none' : root],
      };
    });
}

async function distribute(client: pg.Client): Promise<void> {
  const { rows } = await client.query<{ name: string }>(
    'select logicalrelid::regclass::text as name from pg_dist_partition',
  );
  await client.query('begin');
  for (const { query, values } of distributions(shardKeys, new Set(rows.map((r) => r.name)))) {
    await client.query(query, values);
  }
  await client.query('commit');
}

/**
 * Applies the pending migrations, forward only. Answers false without connecting when this
 * instance must not migrate (`mayMigrate`) or `run_on_start` is off.
 */
export async function runMigrations(
  { postgres, migrations }: { postgres: PostgresConfig; migrations: StorageConfig['migrations'] },
  mayMigrate: boolean,
): Promise<boolean> {
  if (!mayMigrate || !migrations.run_on_start) return false;
  const client = new pg.Client(await clientConfig(postgres));
  await client.connect();
  try {
    // Held until the connection closes, so a second instance waits and then finds nothing to do.
    await client.query("select pg_advisory_lock(hashtext('moneta:migrate'))");
    await migrate(drizzle(client), { migrationsFolder });
    if (postgres.citus) await distribute(client);
  } finally {
    await client.end();
  }
  return true;
}
