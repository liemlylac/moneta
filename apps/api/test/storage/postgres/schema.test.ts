import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clientConfig, runMigrations } from '../../../src/storage/postgres/migrate.js';
import { records } from '../../../src/storage/postgres/schema/index.js';
import { createDatabase, dropDatabase, query, testStorage } from './test-config.js';

// crypto-spec § Envelope; a trailing ? marks a nullable column.
const spec = {
  records:
    'space_id record_id seq epoch schema_version format author_device_id version dev_seq ' +
    'prev_hash nonce ciphertext signature updated_at deleted_at?',
  record_stubs:
    'space_id record_id version seq epoch schema_version format author_device_id dev_seq ' +
    'prev_hash nonce ciphertext_hash signature superseded_at',
  push_refusals: 'space_id record_id version author_device_id reason created_at',
};

let database: string;
beforeAll(async () => {
  database = await createDatabase();
  const { postgres, migrations } = testStorage(database);
  await runMigrations({ postgres: postgres!, migrations }, true);
});
afterAll(async () => {
  await dropDatabase(database);
});

const indexes = async (table: string) => {
  const rows = await query<{ indexdef: string }>(
    database,
    `select indexdef from pg_indexes where tablename = '${table}'`,
  );
  return rows.map(({ indexdef }) =>
    indexdef.replace(/^CREATE (UNIQUE )?INDEX .* USING btree/, '$1'),
  );
};

describe('the migrated schema', () => {
  it.each(Object.entries(spec))('gives %s exactly the columns of the spec', async (table, list) => {
    const rows = await query<{ name: string }>(
      database,
      `select column_name || case is_nullable when 'YES' then '?' else '' end as name
       from information_schema.columns where table_name = '${table}'`,
    );
    expect(rows.map((row) => row.name).sort()).toEqual(list.split(' ').sort());
  });

  it('keys push_refusals on the copy', async () => {
    expect(await indexes('push_refusals')).toEqual([
      'UNIQUE  (space_id, record_id, version, author_device_id)',
    ]);
  });

  it.each(['records', 'record_stubs'])('indexes %s for its reads', async (table) => {
    const found = await indexes(table);
    expect(found).toContain('UNIQUE  (space_id, seq)');
    const primary =
      table === 'records'
        ? ['UNIQUE  (space_id, record_id)', 'UNIQUE  (space_id, author_device_id, dev_seq)']
        : ['UNIQUE  (space_id, record_id, version, author_device_id)'];
    expect(found).toEqual(expect.arrayContaining(primary));
  });

  it('round-trips bytes and times through the Drizzle columns', async () => {
    const client = new pg.Client(await clientConfig(testStorage(database).postgres!));
    await client.connect();
    const bytes = new Uint8Array([0, 1, 255]);
    const row = {
      spaceId: '00000000-0000-7000-8000-000000000001',
      recordId: '00000000-0000-7000-8000-000000000002',
      authorDeviceId: '00000000-0000-7000-8000-000000000003',
      seq: Number.MAX_SAFE_INTEGER,
      epoch: 0,
      schemaVersion: 2,
      format: 1,
      version: 1,
      devSeq: 1,
      prevHash: bytes,
      nonce: bytes,
      ciphertext: bytes,
      signature: bytes,
      updatedAt: new Date(1),
    };
    try {
      const db = drizzle(client);
      await db.insert(records).values(row);
      const [stored] = await db.select().from(records);
      const buffer = Buffer.from(bytes);
      const read = { prevHash: buffer, nonce: buffer, ciphertext: buffer, signature: buffer };
      expect(stored).toEqual({ ...row, ...read, deletedAt: null });
    } finally {
      await client.end();
    }
  });
});

describe('dropDatabase', () => {
  it.each(['moneta', 'postgres', 'moneta_test_x; drop database moneta'])(
    'refuses %s',
    async (name) => {
      await expect(dropDatabase(name)).rejects.toThrow('not a test database');
    },
  );
});
