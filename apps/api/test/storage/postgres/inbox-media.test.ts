import { objectId } from '../../../src/storage/keys.js';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createStorage, deviceId, type StorageHandle } from '../../../src/storage/index.js';
import { createPool, defaultTimeouts } from '../../../src/storage/postgres/client.js';
import { inboxSuite } from '../conformance/inbox.js';
import { mediaSuite } from '../conformance/media.js';
import { userSpacesSuite } from '../conformance/user-spaces.js';
import { alice, bytes } from '../conformance/users.js';
import { createDatabase, dropDatabase, testStorage } from './test-config.js';

let base: StorageHandle;
let pool: pg.Pool;
const cleanup: (() => Promise<void>)[] = [];

beforeAll(async () => {
  const name = await createDatabase();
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
  await pool.query('truncate user_spaces, inbox_messages, inbox_offers, media, object_ids');
});

const fixture = () => ({ storage: base.storage, close: async () => {} });
userSpacesSuite(fixture);
inboxSuite(fixture);
mediaSuite(fixture);

it('appends after a message from a worker with a faster clock', async () => {
  const phone = deviceId('00000000-0000-7000-8000-000000000001');
  const previous = 'eeeeeeee-eeee-7000-8000-000000000001';
  await pool.query(
    `insert into inbox_messages (user_id,device_id,message_id,kind,ciphertext,expires_at)
    values ($1,$2,$3,'link',$4,$5)`,
    [alice, phone, previous, bytes(1), new Date(5000)],
  );
  const { inbox } = base.storage;
  const box = { deviceId: phone };
  const result = await inbox.sendToInbox(
    alice,
    box,
    { type: 'link', ciphertext: bytes(2) },
    { now: 0, expiresAt: 5000, cap: 2 },
  );
  expect(result.status).toBe('sent');
  const listed = await inbox.listInbox(alice, box, { ...box, familyId: previous }, 0, 2);
  expect(listed.map((m) => m.messageId)).toEqual([
    previous,
    result.status === 'sent' && result.messageId,
  ]);
});

it('counts removed bytes at the Unix epoch until the period boundary', async () => {
  const { media } = base.storage;
  const limits = {
    maxPendingUploads: 1,
    maxStorageBytes: 1,
    periods: [{ periodMs: 10, maxBytes: 1 }],
  };
  const first = objectId('00000000-0000-7000-8000-000000000001');
  const second = objectId('00000000-0000-7000-8000-000000000002');
  const reserve = (id: typeof first, createdAt: number) =>
    media.reserve(alice, { objectId: id, size: 1, createdAt }, limits);
  expect(await reserve(first, 0)).toEqual({ status: 'reserved' });
  await media.delete(alice, first);
  expect(await reserve(second, 9)).toEqual({ status: 'quota_exceeded' });
  expect(await media.get(alice, second)).toBeUndefined();
  expect(await reserve(second, 10)).toEqual({ status: 'reserved' });
  await expect(reserve(first, 11)).rejects.toMatchObject({ kind: 'already_exists' });
});
