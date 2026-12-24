import { uuidv7 } from '@moneta/schema';
import pg from 'pg';
import { storageSchema, type StorageConfig } from '../../../src/config/sections/storage.js';

// The compose and CI credentials. Never 5432, which may be another project's database.
const server = { host: '127.0.0.1', port: 55432, user: 'moneta', password: 'moneta' };
const prefix = 'moneta_test_';

export function testStorage(database: string, postgres = {}): StorageConfig {
  return storageSchema.parse({ postgres: { ...server, database, ...postgres } });
}

async function admin(statement: string): Promise<void> {
  const client = new pg.Client({ ...server, database: 'moneta' });
  try {
    await client.connect();
  } catch (cause) {
    const at = `${server.host}:${String(server.port)}`;
    throw new Error(
      `Postgres is unreachable at ${at}; run \`docker compose up -d --wait postgres\``,
      { cause },
    );
  }
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

export async function createDatabase(): Promise<string> {
  const name = `${prefix}${uuidv7().replaceAll('-', '')}`;
  await admin(`create database ${name}`);
  return name;
}

export async function dropDatabase(name: string): Promise<void> {
  if (!new RegExp(`^${prefix}[0-9a-f]+$`).test(name)) {
    throw new Error(`refusing to drop ${name}: not a test database`);
  }
  await admin(`drop database ${name} with (force)`);
}

export async function query<Row extends pg.QueryResultRow>(
  database: string,
  statement: string,
): Promise<Row[]> {
  const client = new pg.Client({ ...server, database });
  await client.connect();
  try {
    return (await client.query<Row>(statement)).rows;
  } finally {
    await client.end();
  }
}
