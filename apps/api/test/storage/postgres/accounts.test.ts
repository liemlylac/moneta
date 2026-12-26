import * as schema from '@moneta/schema';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AlreadyExistsError,
  ConflictError,
  createStorage,
  deviceId,
  NotFoundError,
  UnavailableError,
  type StorageHandle,
} from '../../../src/storage/index.js';
import { createPool, defaultTimeouts, query } from '../../../src/storage/postgres/client.js';
import {
  assertRegistration,
  copyDevice,
  createDevices,
  isUuid,
  registerLocked,
} from '../../../src/storage/postgres/devices.js';
import { createKeys } from '../../../src/storage/postgres/keys.js';
import { createOutboxWriter } from '../../../src/storage/postgres/outbox.js';
import {
  createUsers,
  firstRow,
  inLiveUser,
  inUser,
  transaction,
} from '../../../src/storage/postgres/users.js';
import { devicesSuite, type DeviceHooks } from '../conformance/devices.js';
import { keyUploadSuite } from '../conformance/key-upload.js';
import { keysSuite } from '../conformance/keys.js';
import { account, alice, bob, bytes, usersSuite } from '../conformance/users.js';
import { createDatabase, dropDatabase, testStorage } from './test-config.js';

const phone = deviceId('00000000-0000-7000-8000-000000000001');
const device = () => ({
  deviceId: phone,
  publicKey: bytes(1, 65),
  certificate: bytes(2, 200),
  jkt: bytes(3),
});

let name: string;
let base: StorageHandle;
let pool: pg.Pool;
const cleanup: (() => Promise<void>)[] = [];

beforeAll(async () => {
  name = await createDatabase();
  cleanup.unshift(() => dropDatabase(name));
  const config = testStorage(name, { pool: { max: 20 } });
  base = await createStorage(config, { roles: ['all'], mayMigrate: true });
  cleanup.unshift(() => base.close());
  pool = createPool(config.postgres!, config.postgres!, defaultTimeouts, vi.fn());
  cleanup.unshift(() => pool.end());
});
afterAll(async () => {
  for (const dispose of cleanup) await dispose();
});
beforeEach(async () => {
  await pool.query(`truncate users, devices, device_certs, refresh_tokens, user_keys, escrow,
    escrow_pairs, escrow_charges, user_outbox`);
});

// The suites share one database, emptied before each test; its pool is wide enough for their races.
function fixture({ onAppend }: DeviceHooks = {}): StorageHandle {
  const devices = createDevices(pool, (db) => ({
    async append(partition, event) {
      await onAppend?.();
      return createOutboxWriter(db, true).append(partition, event);
    },
  }));
  return { storage: { ...base.storage, devices }, close: async () => {} };
}

describe('postgres accounts', () => {
  usersSuite(() => fixture());
  devicesSuite(fixture);
  keysSuite(() => fixture());
  keyUploadSuite(fixture);
});

const failure = (code: string) =>
  Object.assign(new pg.DatabaseError('planted-secret', 0, 'error'), { code });

describe('transaction', () => {
  const rows = () => query(pool, 'select 1 from users', []).then(({ rowCount }) => rowCount);
  const insert = `insert into users (user_id, email_hash, version) values ('u', 'e', 1)`;

  it('commits the work and rolls back a failed one, passing its error on', async () => {
    const own = new Error('own');
    await expect(
      transaction(pool, async ({ run }) => {
        await run(insert);
        throw own;
      }),
    ).rejects.toBe(own);
    expect(await rows()).toBe(0);
    await transaction(pool, ({ run }) => run(insert));
    expect(await rows()).toBe(1);
    await expect(transaction(pool, ({ run }) => run(insert))).rejects.toBeInstanceOf(
      AlreadyExistsError,
    );
  });

  it.each([
    ['40001', 2, 3],
    ['40P01', 2, 3],
    ['40001', 3, 3],
  ])('runs the whole work again after %s, %i times', async (code, fails, runs) => {
    let calls = 0;
    const result = transaction(pool, async ({ run }) => {
      calls += 1;
      await run(insert);
      if (calls <= fails) {
        await run(`do $$ begin raise exception using errcode = '${code}'; end $$`);
      }
      return 'done';
    });
    if (fails < runs) await expect(result).resolves.toBe('done');
    else await expect(result).rejects.toBeInstanceOf(ConflictError);
    expect(calls).toBe(runs);
    expect(await rows()).toBe(fails < runs ? 1 : 0);
  });

  it('reads the first row and keeps nothing of a driver error', async () => {
    const read = (values: number[]) =>
      transaction(pool, ({ run }) => firstRow(run, 'select unnest($1::int[]) as n', [values]));
    expect(await read([1, 2])).toEqual({ n: 1 });
    expect(await read([])).toBeUndefined();
    const failing = transaction(pool, ({ run }) => run('select * from planted_secret'));
    const error: unknown = await failing.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnavailableError);
    expect(String((error as Error).stack)).not.toContain('planted_secret');
  });

  it('discards a connection that cannot roll back and survives its loss', async () => {
    const release = vi.fn();
    const client = {
      on: vi.fn((_: string, listener: (error: Error) => void) => {
        listener(new Error('lost'));
      }),
      off: vi.fn(),
      release,
      query: vi.fn((text: string) =>
        text === 'begin' ? Promise.resolve() : Promise.reject(failure('57P01')),
      ),
    };
    const broken = { connect: () => Promise.resolve(client) } as unknown as pg.Pool;
    await expect(transaction(broken, ({ run }) => run('select 1'))).rejects.toBeInstanceOf(
      UnavailableError,
    );
    expect(release).toHaveBeenCalledWith(true);
    const none = { connect: () => Promise.reject(new Error('refused')) } as unknown as pg.Pool;
    await expect(transaction(none, () => Promise.resolve())).rejects.toThrow(UnavailableError);
  });
});

const blocked = () =>
  vi.waitFor(async () => {
    const waiting = await pool.query(
      `select 1 from pg_stat_activity
       where datname = current_database() and wait_event_type = 'Lock'`,
    );
    expect(waiting.rowCount).toBe(1);
  });

describe('partition lock', () => {
  it('tells apart a missing, a deleted and a live user', async () => {
    const seen = () => inUser(pool, alice, async (_, user) => user);
    const live = () => inLiveUser(pool, alice, async () => 'live');
    expect(await seen()).toBeUndefined();
    await expect(live()).rejects.toBeInstanceOf(NotFoundError);
    await createUsers(pool).create(account());
    expect(await seen()).toEqual({ deletedAt: null });
    expect(await live()).toBe('live');
    await createUsers(pool).markDeleted(alice, 5);
    expect(await seen()).toEqual({ deletedAt: new Date(5) });
    await expect(live()).rejects.toBeInstanceOf(NotFoundError);
  });

  it('holds a deletion back until the write in the partition is over', async () => {
    const users = createUsers(pool);
    await users.create(account());
    let deleted: Promise<void> | undefined;
    await inLiveUser(pool, alice, async () => {
      deleted = users.markDeleted(alice, 5);
      await blocked();
    });
    await deleted;
    expect((await users.get(alice))?.deletedAt).toBe(5);
  });
});

describe('devices and keys adapters', () => {
  beforeEach(async () => {
    await createUsers(pool).create(account());
    await createUsers(pool).create(account(bob));
  });

  it('checks ids and registration input', () => {
    expect(isUuid(phone)).toBe(true);
    for (const id of ['', 'missing', `${phone}0`]) expect(isUuid(id)).toBe(false);
    expect(assertRegistration.bind(null, 1, undefined)).not.toThrow();
    expect(assertRegistration.bind(null, 0, undefined)).toThrow(RangeError);
    expect(assertRegistration.bind(null, 1, { familyId: 'x', at: -1 })).toThrow(RangeError);
    const input = device();
    const copy = copyDevice(input);
    input.publicKey.fill(0);
    expect(copy.publicKey).toEqual(Buffer.from(bytes(1, 65)));
  });

  it('makes a rotation queued behind a revocation see it', async () => {
    const keys = createKeys(pool);
    const newKeys = { umkPub: bytes(30), uekBinding: bytes(31), backupBlob: bytes(32) };
    await keys.initialize(alice, newKeys, device(), 5);
    const rotation = {
      ...newKeys,
      newUmkPub: bytes(40),
      rotation: bytes(41),
      certificates: [{ deviceId: phone, certificate: bytes(42, 200) }],
    };
    let rotated: Promise<void> | undefined;
    const { storage } = fixture({
      async onAppend() {
        rotated = expect(keys.rotate(alice, rotation)).rejects.toBeInstanceOf(ConflictError);
        await blocked();
      },
    });
    await storage.devices.revoke(alice, phone, bytes(90), 5);
    await rotated;
  });

  it('allocates escrow ids in creation order across independent adapters', async () => {
    const generated = vi.spyOn(schema, 'uuidv7');
    generated
      .mockReturnValueOnce('ffffffff-fffe-7fff-bfff-ffffffffffff')
      .mockReturnValue('00000000-0000-7000-8000-000000000001');
    try {
      const first = createKeys(pool);
      const other = createKeys(pool);
      const pair = { opaqueRecord: bytes(1), pepper: bytes(2) };
      const a = await first.putPendingEscrow(alice, pair);
      const b = await other.putPendingEscrow(alice, pair);
      expect(b).toBe('ffffffff-ffff-7000-8000-000000000000');
      await first.confirmPendingEscrow(alice, a);
      const c = await first.putPendingEscrow(alice, pair);
      const d = await other.putPendingEscrow(alice, pair);
      const e = await other.putPendingEscrow(alice, pair, b);
      expect((await first.getEscrow(alice)).pending.map((row) => row.pairId)).toEqual([b, d, e]);
      await expect(first.confirmPendingEscrow(alice, c)).rejects.toBeInstanceOf(ConflictError);
      await other.confirmPendingEscrow(alice, d);
      const escrow = await first.getEscrow(alice);
      expect(escrow.active?.pairId).toBe(d);
      expect(escrow.pending.map((row) => row.pairId)).toEqual([e]);
      await expect(first.confirmPendingEscrow(alice, b)).rejects.toBeInstanceOf(ConflictError);
    } finally {
      generated.mockRestore();
    }
  });

  it.each(['40001', '40P01'])('retries a withdrawal when append fails with %s', async (code) => {
    let appends = 0;
    const devices = createDevices(pool, (db) => ({
      async append(partition, event) {
        const spy =
          ++appends === 1 ? vi.spyOn(db, 'query').mockRejectedValueOnce(failure(code)) : undefined;
        try {
          return await createOutboxWriter(db, true).append(partition, event);
        } finally {
          spy?.mockRestore();
        }
      },
    }));
    await devices.register(alice, device(), 5);
    await devices.revoke(alice, phone, bytes(90), 5);
    expect(appends).toBe(2);
    expect(await devices.isRevoked(alice, phone)).toBe(true);
    expect(await base.storage.outbox.claim({ kind: 'user', key: alice }, 10, 1000)).toHaveLength(1);
  });

  it('stops a withdrawal whose user was absent when the partition lock was taken', async () => {
    const users = createUsers(pool);
    const devices = createDevices(pool);
    const missing = account().userId;
    await pool.query('delete from users where user_id = $1', [missing]);
    const client = await pool.connect();
    const queryable: { query: (text: string, values?: unknown[]) => Promise<pg.QueryResult> } =
      client;
    const original = queryable.query.bind(client);
    const spy = vi.spyOn(queryable, 'query');
    // The lock query sees no user, then a different connection creates its partition.
    spy.mockImplementationOnce(original).mockImplementationOnce(async () => {
      const result = await original('select deleted_at from users where user_id = $1 for update', [
        missing,
      ]);
      await users.create(account());
      await devices.register(missing, device(), 5);
      return result;
    });
    const mocked = { connect: async () => client } as unknown as pg.Pool;
    try {
      await expect(createDevices(mocked).deactivate(missing, phone, 5)).rejects.toBeInstanceOf(
        NotFoundError,
      );
      expect((await devices.get(missing, phone))?.deactivatedAt).toBeUndefined();
      expect(await base.storage.outbox.claim({ kind: 'user', key: missing }, 10, 1000)).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it('writes nothing when the keys check of a registration refuses', async () => {
    const refused = inLiveUser(pool, alice, ({ run }) =>
      registerLocked(run, alice, copyDevice(device()), 1, undefined, () =>
        Promise.reject(new ConflictError()),
      ),
    );
    await expect(refused).rejects.toBeInstanceOf(ConflictError);
    expect(await createDevices(pool).list(alice)).toEqual([]);
  });

  it('knows no family, pair or charge by an id that is no UUID', async () => {
    const devices = createDevices(pool);
    const keys = createKeys(pool);
    const attempt = { jkt: bytes(3), presentedHash: bytes(4), newHash: bytes(5), at: 1 };
    for (const call of [
      () => devices.rotate(alice, 'missing', attempt),
      () => devices.touch(alice, 'missing', 1),
      () => devices.revokeFamily(alice, 'missing'),
      () => devices.register(alice, device(), 5, { familyId: 'missing', at: 1 }),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(NotFoundError);
    }
    await keys.putPendingEscrow(alice, { opaqueRecord: bytes(1), pepper: bytes(2) }, 'missing');
    await expect(keys.confirmPendingEscrow(alice, 'missing')).rejects.toBeInstanceOf(ConflictError);
    await keys.refundAttempt(alice, 'missing');
    const family = await devices.createFamily(alice, { jkt: bytes(3), endsAt: 9 }, bytes(4));
    await devices.revokeFamilies(alice, 'missing');
    expect(await devices.rotate(alice, family, attempt)).toBe('revoked');
  });
});
