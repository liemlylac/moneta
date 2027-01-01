import pg from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { createDevices } from '../../../src/storage/postgres/devices.js';
import { createUsers } from '../../../src/storage/postgres/users.js';
import { sessionFamilySuite } from '../conformance/session-family.js';
import { createDatabase, dropDatabase, testStorage } from './test-config.js';
import { createPool, defaultTimeouts } from '../../../src/storage/postgres/client.js';
import { createOutboxWriter } from '../../../src/storage/postgres/outbox.js';
import { createStorage } from '../../../src/storage/index.js';
import type { StorageHandle } from '../../../src/storage/storage.js';
import type { OutboxWriter } from '../../../src/storage/ports/outbox.js';
import type { Queryable } from '../../../src/storage/postgres/client.js';

let database: string;
let pool: pg.Pool;
let handle: StorageHandle;
const cleanup: (() => Promise<void>)[] = [];

beforeAll(async () => {
  database = await createDatabase();
  cleanup.unshift(() => dropDatabase(database));
  const config = testStorage(database);
  handle = await createStorage(config, { roles: ['all'], mayMigrate: true });
  cleanup.unshift(() => handle.close());
  pool = createPool(config.postgres!, config.postgres!, defaultTimeouts, () => {});
  cleanup.unshift(() => pool.end());
});
afterAll(async () => {
  for (const dispose of cleanup) await dispose();
});

sessionFamilySuite(() => {
  const devices = createDevices(pool, (db: Queryable): OutboxWriter =>
    createOutboxWriter(db, true),
  );
  return {
    devices,
    users: createUsers(pool),
    reset: async () => {
      await pool.query(
        'truncate users, devices, device_certs, refresh_tokens, user_keys, escrow, escrow_pairs, escrow_charges, user_outbox',
      );
    },
  };
});

// Reopening the database pool must retain independent session deadlines and refresh activity.
import { describe, expect, it } from 'vitest';
import { bytes, account } from '../conformance/users.js';
import { deviceId } from '../../../src/storage/keys.js';

describe('postgres persisted session family', () => {
  it('reopens with the same lifetime after promotion and rotation', async () => {
    await pool.query(
      'truncate users, devices, device_certs, refresh_tokens, user_keys, escrow, escrow_pairs, escrow_charges, user_outbox',
    );
    const user = account();
    await handle.storage.users.create(user);
    const phone = deviceId('00000000-0000-7000-8000-000000000011');
    const key = bytes(31);
    await handle.storage.devices.register(
      user.userId,
      {
        deviceId: phone,
        publicKey: bytes(32, 65),
        certificate: bytes(33, 200),
        jkt: key,
      },
      5,
    );
    const familyId = await handle.storage.devices.createFamily(
      user.userId,
      {
        jkt: key,
        endsAt: 30_000,
        lifetime: { issuedAt: 1_000, absoluteEndsAt: 50_000, idleLifetimeMs: 5_000 },
      },
      bytes(34),
    );
    await handle.storage.devices.register(
      user.userId,
      {
        deviceId: phone,
        publicKey: bytes(32, 65),
        certificate: bytes(33, 200),
        jkt: key,
      },
      5,
      { familyId, at: 2_000 },
    );
    await handle.storage.devices.rotate(user.userId, familyId, {
      jkt: key,
      presentedHash: bytes(34),
      newHash: bytes(35),
      at: 3_000,
    });
    await pool.end();
    const config = testStorage(database);
    pool = createPool(config.postgres!, config.postgres!, defaultTimeouts, () => {});
    const reopened = createDevices(pool, (db: Queryable): OutboxWriter =>
      createOutboxWriter(db, true),
    );
    expect(await reopened.getFamily(user.userId, familyId, 3_001)).toMatchObject({
      issuedAt: 1_000,
      absoluteEndsAt: 50_000,
      idleEndsAt: 8_000,
      lastActivityAt: 3_000,
      live: true,
    });
  });
});
