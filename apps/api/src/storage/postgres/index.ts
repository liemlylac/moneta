import { fileURLToPath } from 'node:url';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import type pg from 'pg';
import type { StorageConfig } from '../../config/sections/storage.js';
import { logEvent } from '../../telemetry/log-event.js';
import { StorageError, UnavailableError } from '../errors.js';
import type { Storage, StorageHandle, StorageOptions } from '../storage.js';
import { createPool, defaultTimeouts, roleConfig, withDeadline } from './client.js';
import { createDevices } from './devices.js';
import { toStorageError } from './errors.js';
import { createInbox } from './inbox.js';
import { createKeys } from './keys.js';
import { createMedia } from './media.js';
import { createLookups } from './lookups.js';
import { clientConfig, runMigrations } from './migrate.js';
import { createOutbox } from './outbox.js';
import { createRecords } from './records.js';
import { createServerMeta } from './server-meta.js';
import { createUserSpaces } from './user-spaces.js';
import { createUsers } from './users.js';

const migrationsFolder = fileURLToPath(new URL('../../../drizzle', import.meta.url));
const OUTDATED =
  'postgres schema is not at the expected version; start an instance with role generic or all ' +
  'and storage.migrations.run_on_start';

async function assertSchema(pool: pg.Pool): Promise<void> {
  const expected = readMigrationFiles({ migrationsFolder }).at(-1)?.folderMillis;
  let applied: string | null | undefined;
  try {
    const { rows } = await pool.query<{ latest: string | null }>(
      'select max(created_at) as latest from drizzle.__drizzle_migrations',
    );
    applied = rows[0]?.latest;
  } catch (error) {
    // An empty database has no migrations table.
    if ((error as pg.DatabaseError).code !== '42P01') throw error;
  }
  if (Number(applied) !== expected) throw new UnavailableError(OUTDATED);
}

// P3-38b replaces this.
const missingPort = () =>
  new Proxy(
    {},
    {
      get: () => () => Promise.reject(new UnavailableError('storage port not implemented')),
    },
  ) as never;

export async function createPostgresStorage(
  { postgres, migrations }: StorageConfig,
  { roles, mayMigrate, metrics }: StorageOptions,
  timeouts = defaultTimeouts,
): Promise<StorageHandle> {
  if (!postgres) throw new UnavailableError('storage.postgres is not configured');
  const connection = await clientConfig(roleConfig(postgres, roles));
  const pool = createPool(connection, postgres, timeouts, (error) => {
    logEvent('error', 'storage.unavailable', { error });
    metrics?.increment('storage_errors_total', { kind: 'unavailable' });
  });
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= withDeadline(pool.end(), timeouts.closeMs));
  try {
    // Migrations need the main user's rights, never a role's.
    const migrating = runMigrations({ postgres, migrations }, mayMigrate);
    if (!(await withDeadline(migrating, timeouts.migrateMs))) await assertSchema(pool);
  } catch (error) {
    logEvent('error', 'storage.unavailable', { error });
    await close();
    throw error instanceof StorageError ? error : toStorageError(error);
  }
  const storage: Storage = {
    serverMeta: createServerMeta(pool),
    lookups: createLookups(pool),
    outbox: createOutbox(pool),
    records: createRecords(pool),
    spaces: missingPort(),
    users: createUsers(pool),
    devices: createDevices(pool),
    keys: createKeys(pool),
    userSpaces: createUserSpaces(pool),
    inbox: createInbox(pool),
    media: createMedia(pool),
  };
  return { storage, close };
}
