import { resetLogSink, setLogSink } from '@moneta/observability';
import { once } from 'node:events';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createMetricsRegistry } from '../../../src/metrics/counters.js';
import { safeErrorLogger } from '../../../src/errors/safe-error-logger.js';
import {
  AlreadyExistsError,
  ConflictError,
  createStorage,
  spaceId,
  UnavailableError,
  userId,
  username,
  type StorageOptions,
} from '../../../src/storage/index.js';
import {
  assertInteger,
  createPool,
  defaultTimeouts,
  query,
  roleConfig,
  withDeadline,
} from '../../../src/storage/postgres/client.js';
import { isRetryable, toStorageError } from '../../../src/storage/postgres/errors.js';
import { createPostgresStorage } from '../../../src/storage/postgres/index.js';
import { createLookups } from '../../../src/storage/postgres/lookups.js';
import { createOutbox, createOutboxWriter } from '../../../src/storage/postgres/outbox.js';
import { createServerMeta } from '../../../src/storage/postgres/server-meta.js';
import { defineConformance } from '../conformance/harness.js';
import { createDatabase, dropDatabase, query as sql, testStorage } from './test-config.js';

const options: StorageOptions = { roles: ['all'], mayMigrate: true };
const alice = userId('u_' + 'a'.repeat(26));
const space = { kind: 'space', key: spaceId('00000000-0000-7000-8000-000000000001') } as const;
const SECRET = 'planted-secret';

async function database(): Promise<string> {
  const name = await createDatabase();
  onTestFinished(() => dropDatabase(name));
  return name;
}

async function start(name: string, over: Partial<StorageOptions> = {}, postgres = {}) {
  const handle = await createStorage(testStorage(name, postgres), { ...options, ...over });
  // Runs before the database is dropped.
  onTestFinished(() => handle.close());
  return handle;
}

function connect(name: string, over = {}) {
  const config = testStorage(name).postgres!;
  return createPool({ ...config, ...over }, config, defaultTimeouts, vi.fn());
}

function testPool(name: string, over = {}) {
  const pool = connect(name, over);
  onTestFinished(() => pool.end());
  return pool;
}

function capture(): () => string {
  const lines: unknown[] = [];
  setLogSink((...line) => lines.push(line));
  onTestFinished(resetLogSink);
  return () => JSON.stringify(lines);
}

describe('conformance', () => {
  let name: string;
  beforeEach(async () => {
    name = await createDatabase();
  });
  afterEach(async () => {
    await dropDatabase(name);
  });
  // A wide pool, so the races of the suites run on parallel connections.
  defineConformance('postgres storage', async () => {
    const handle = await createStorage(testStorage(name, { pool: { max: 20 } }), options);
    const pool = connect(name);
    return {
      storage: handle.storage,
      outboxWriter: createOutboxWriter(pool),
      async close() {
        await pool.end();
        await handle.close();
      },
    };
  });
});

describe('createPostgresStorage', () => {
  it.each([
    ['the instance may not migrate', { mayMigrate: false }, {}],
    ['run_on_start is off', {}, { run_on_start: false }],
  ])('refuses an empty database and creates nothing when %s', async (_, over, migrations) => {
    const name = await database();
    const config = testStorage(name);
    const off = { ...config, migrations: { ...config.migrations, ...migrations } };
    await expect(createStorage(off, { ...options, ...over })).rejects.toThrow(
      'not at the expected version',
    );
    const found = await sql(
      name,
      "select 1 from pg_tables where schemaname <> 'pg_catalog' and schemaname <> 'information_schema'",
    );
    expect(found).toEqual([]);
  });

  it('starts without migrating on a current schema and refuses an older one', async () => {
    const name = await database();
    await start(name);
    await start(name, { mayMigrate: false });
    await sql(name, 'update drizzle.__drizzle_migrations set created_at = created_at - 1');
    await expect(start(name, { mayMigrate: false })).rejects.toBeInstanceOf(UnavailableError);
  });

  it('logs in with the role credentials, which migrations do not use', async () => {
    const name = await database();
    const role_credentials = { sync: { user: 'nobody_such', password: SECRET } };
    await start(name, { roles: ['all'] }, { role_credentials });
    const output = capture();
    const failed = start(name, { roles: ['sync'], mayMigrate: false }, { role_credentials });
    const error: unknown = await failed.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnavailableError);
    expect(String(error)).not.toContain(SECRET);
    expect(output()).toContain('storage.unavailable');
    expect(output()).not.toContain(SECRET);
    expect(output()).not.toContain('nobody_such');
  });

  it('rejects the ports of later tickets and closes only once', async () => {
    const handle = await start(await database());
    const { storage } = handle;
    await expect(storage.spaces.get(space.key)).rejects.toThrow('not implemented');
    await handle.close();
    await handle.close();
    await expect(storage.serverMeta.getServerName()).rejects.toBeInstanceOf(UnavailableError);
  });

  it('gives up on a database that accepts the connection and never answers', async () => {
    const sockets: Socket[] = [];
    const silent = createServer((socket) => void sockets.push(socket)).listen(0, '127.0.0.1');
    await once(silent, 'listening');
    onTestFinished(() => {
      sockets.forEach((socket) => socket.destroy());
      silent.close();
    });
    capture();
    const config = testStorage('any', { port: (silent.address() as AddressInfo).port });
    const none = createPostgresStorage({ ...config, postgres: undefined }, options);
    await expect(none).rejects.toThrow('not configured');
    const short = { connectMs: 200, migrateMs: 500, closeMs: 500 };
    for (const mayMigrate of [true, false]) {
      await expect(
        createPostgresStorage(config, { ...options, mayMigrate }, short),
      ).rejects.toBeInstanceOf(UnavailableError);
    }
  });

  it('logs and counts a lost idle connection without stopping', async () => {
    const name = await database();
    const metrics = createMetricsRegistry();
    const { storage } = await start(name, { metrics });
    await storage.serverMeta.getServerName();
    const output = capture();
    await sql(
      name,
      `select pg_terminate_backend(pid) from pg_stat_activity
       where datname = current_database() and pid <> pg_backend_pid()`,
    );
    await vi.waitFor(() => {
      expect(metrics.snapshot()).toMatchObject([
        { name: 'storage_errors_total', labels: { kind: 'unavailable' } },
      ]);
    });
    expect(output()).toContain('storage.unavailable');
    expect(await storage.serverMeta.getServerName()).toBeUndefined();
  });
});

describe('driver errors', () => {
  const failed = (code: string) =>
    Object.assign(new pg.DatabaseError(`near ${SECRET}`, 0, 'error'), { code });

  it('maps SQLSTATE codes and keeps nothing else of the error', () => {
    expect(toStorageError(failed('23505'))).toBeInstanceOf(AlreadyExistsError);
    expect(toStorageError(failed('40001'))).toBeInstanceOf(ConflictError);
    expect(toStorageError(failed('40P01'))).toBeInstanceOf(ConflictError);
    expect(isRetryable(failed('23505'))).toBe(false);
    for (const error of [failed('42P01'), new Error(SECRET)]) {
      const mapped = toStorageError(error);
      expect(mapped).toBeInstanceOf(UnavailableError);
      expect(mapped.message).not.toContain(SECRET);
      expect(mapped.cause).toBeUndefined();
    }
    const own = new ConflictError();
    expect(toStorageError(own)).toBe(own);
  });

  it.each([
    [1, 3, 2],
    [3, 3, 3],
    [3, 1, 1],
  ])(
    'after %s serialization failures with %s attempts runs %s times',
    async (fails, attempts, runs) => {
      const run = vi.fn().mockResolvedValue({ rows: [] });
      for (let i = 0; i < fails; i += 1) run.mockRejectedValueOnce(failed('40001'));
      const result = query({ query: run }, 'select 1', [], attempts);
      if (fails < attempts) await expect(result).resolves.toEqual({ rows: [] });
      else await expect(result).rejects.toBeInstanceOf(ConflictError);
      expect(run).toHaveBeenCalledTimes(runs);
    },
  );

  it('maps a forced unique violation and logs no statement or value', async () => {
    const name = await database();
    await start(name);
    const pool = testPool(name);
    const insert = () =>
      query(pool, 'insert into server_meta (key, value) values ($1, $2)', [SECRET, SECRET]);
    await insert();
    const output = capture();
    const error: unknown = await insert().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AlreadyExistsError);
    safeErrorLogger.error(error);
    for (const text of [output(), String((error as Error).stack)]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain('server_meta');
    }
  });

  it('maps a connection killed during a statement to unavailable', async () => {
    const name = await database();
    await start(name);
    const pool = testPool(name);
    const running = expect(query(pool, 'select pg_sleep(20)', [])).rejects.toBeInstanceOf(
      UnavailableError,
    );
    await vi.waitFor(async () => {
      const killed = await sql(
        name,
        `select pg_terminate_backend(pid) from pg_stat_activity
         where datname = current_database() and query = 'select pg_sleep(20)'`,
      );
      expect(killed).toHaveLength(1);
    });
    await running;
  });

  it('maps an unreachable server to unavailable in every port', async () => {
    const pool = testPool('any', { port: 1 });
    const calls = [
      createServerMeta(pool).getServerName(),
      createLookups(pool).get('username', username('alice')),
      createOutbox(pool).listPending(1),
      createOutboxWriter(pool).append(space, { kind: 'index', payload: {} }),
    ];
    for (const call of calls) await expect(call).rejects.toBeInstanceOf(UnavailableError);
  });
});

describe('adapter details', () => {
  it('claims object ids once and keeps any JSON payload', async () => {
    const name = await database();
    const { storage } = await start(name);
    const pool = testPool(name);
    const object = '00000000-0000-7000-8000-00000000000b' as never;
    await storage.lookups.insertIfAbsent('object_id', object, alice);
    await expect(storage.lookups.insertIfAbsent('object_id', object, alice)).rejects.toBeInstanceOf(
      AlreadyExistsError,
    );
    expect(await storage.lookups.get('object_id', object)).toBe(alice);
    const writer = createOutboxWriter(pool);
    const payloads = [[1, [2]], 'text', null, 0];
    for (const payload of payloads) await writer.append(space, { kind: 'index', payload });
    const claimed = await storage.outbox.claim(space, 10, 60_000);
    expect(claimed.map((entry) => entry.payload)).toEqual(payloads);
  });

  it('gives an appended entry to nobody until its transaction commits', async () => {
    const name = await database();
    const { storage } = await start(name);
    const pool = testPool(name);
    const client = await pool.connect();
    try {
      await client.query('begin');
      await createOutboxWriter(client).append(space, { kind: 'index', payload: 1 });
      await client.query('rollback');
    } finally {
      client.release();
    }
    expect(await storage.outbox.claim(space, 1, 1000)).toEqual([]);
  });

  it('applies role credentials only to a single role that has them', () => {
    const pool = testPool('any');
    expect(pool.options).toMatchObject({
      min: 5,
      max: 20,
      statement_timeout: 30_000,
      connectionTimeoutMillis: defaultTimeouts.connectMs,
    });
    expect(pool.listenerCount('error')).toBe(1);
    const postgres = testStorage('any', {
      role_credentials: { sync: { user: 'sync_user', password: 'p' } },
    }).postgres!;
    expect(roleConfig(postgres, ['sync'])).toMatchObject({ user: 'sync_user', password: 'p' });
    for (const roles of [[], ['all'], ['keys'], ['sync', 'keys']]) {
      expect(roleConfig(postgres, roles)).toBe(postgres);
    }
  });

  it('checks integers and deadlines', async () => {
    expect(assertInteger.bind(null, 'limit', 1, 0)).not.toThrow();
    expect(assertInteger.bind(null, 'limit', -1, 0)).toThrow(RangeError);
    await expect(withDeadline(Promise.resolve(1), 1000)).resolves.toBe(1);
    await expect(withDeadline(new Promise(() => {}), 10)).rejects.toBeInstanceOf(UnavailableError);
  });
});
