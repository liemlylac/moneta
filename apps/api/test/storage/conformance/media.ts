import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { objectId } from '../../../src/storage/keys.js';
import type { Lookups } from '../../../src/storage/ports/lookups.js';
import type { Media, MediaLimits } from '../../../src/storage/ports/media.js';
import type { StorageHandle } from '../../../src/storage/storage.js';
import { alice, bob } from './users.js';

const uuid = (n: number) => objectId(`00000000-0000-7000-8000-${String(n).padStart(12, '0')}`);
const file = uuid(1);
const open: MediaLimits = { maxStorageBytes: null, maxPendingUploads: 100, periods: [] };
const day = { periodMs: 1000, maxBytes: 30 };
const reserved = { status: 'reserved' };
const refused = { status: 'quota_exceeded' };
const notFound = { status: 'rejected', reason: { kind: 'not_found' } };
const done = { status: 'fulfilled' };
const orders = [false, true];

// Starts the calls in the given or the reverse order; results keep the given order.
function settle<T>(calls: (() => Promise<T>)[], reversed: boolean) {
  const started = (reversed ? [...calls].reverse() : calls).map((call) => call());
  return Promise.allSettled(reversed ? started.reverse() : started);
}

export function mediaSuite(factory: () => StorageHandle | Promise<StorageHandle>): void {
  describe('media', () => {
    let handle: StorageHandle;
    let media: Media;
    let lookups: Lookups;
    let probe = 90;
    beforeEach(async () => {
      handle = await factory();
      ({ media, lookups } = handle.storage);
    });
    afterEach(() => handle.close());

    const reserve = (n: number, limits = open, size = 10, createdAt = 5000, user = alice) =>
      media.reserve(user, { objectId: uuid(n), size, createdAt }, limits);
    const get = (n: number, user = alice) => media.get(user, uuid(n));
    const complete = (n: number, completedAt = 6000, olderThan = 0, user = alice) =>
      media.complete(user, uuid(n), { completedAt, olderThan });
    const remove = (n: number, user = alice) => media.delete(user, uuid(n));
    const purge = (olderThan = 5001, user = alice) => media.purgeExpired(user, olderThan);
    const storage = (maxStorageBytes: number) => ({ ...open, maxStorageBytes });
    const pending = (maxPendingUploads: number) => ({ ...open, maxPendingUploads });
    const snapshot = () => Promise.all([1, 2, 3].map((n) => get(n)));
    // Stored bytes are exactly `used`: one more byte fits above it and not at it.
    const expectStored = async (used: number) => {
      probe += 1;
      expect(await reserve(probe, storage(used), 1)).toEqual(refused);
      expect(await reserve(probe, storage(used + 1), 1)).toEqual(reserved);
      await remove(probe);
    };

    it('keeps one object_id lookup, written before the object', async () => {
      await lookups.insertIfAbsent('object_id', file, alice);
      expect(await lookups.get('object_id', file)).toBe(alice);
      expect(await media.get(alice, file)).toBeUndefined();
      await expect(lookups.insertIfAbsent('object_id', file, bob)).rejects.toMatchObject({
        kind: 'already_exists',
      });
      expect(await lookups.get('object_id', file)).toBe(alice);
      expect(await lookups.get('object_id', uuid(2))).toBeUndefined();
    });

    it.each(orders)('lets one of two lookup inserts win (reversed: %s)', async (reversed) => {
      const users = [alice, bob];
      const results = await settle(
        users.map((user) => () => lookups.insertIfAbsent('object_id', file, user)),
        reversed,
      );
      const winner = results[0]?.status === 'fulfilled' ? 0 : 1;
      expect(results[winner]).toMatchObject(done);
      expect(results[1 - winner]).toMatchObject({ reason: { kind: 'already_exists' } });
      expect(await lookups.get('object_id', file)).toBe(users[winner]);
    });

    it('keeps the id, uploader, size and times of an object', async () => {
      expect(await reserve(1)).toEqual(reserved);
      const object = { objectId: file, uploader: alice, size: 10, createdAt: 5000 };
      expect(await get(1)).toStrictEqual(object);
      await complete(1);
      expect(await get(1)).toStrictEqual({ ...object, completedAt: 6000 });
    });

    it('copies what comes in and what goes out', async () => {
      const object = { objectId: file, size: 10, createdAt: 5000 };
      const limits = { ...storage(10), periods: [{ ...day }] };
      const reserving = media.reserve(alice, object, limits);
      object.size = 999;
      await reserving;
      const times = { completedAt: 6000, olderThan: 0 };
      const completing = media.complete(alice, file, times);
      times.completedAt = 1;
      await completing;
      const out = await get(1);
      if (out) out.size = 0;
      expect(await get(1)).toMatchObject({ size: 10, completedAt: 6000 });
      await expectStored(10);
    });

    it('keeps each user apart', async () => {
      await reserve(1, storage(10));
      expect(await reserve(2, storage(10), 10, 5000, bob)).toEqual(reserved);
      expect(await get(1, bob)).toBeUndefined();
      await expect(complete(1, 6000, 0, bob)).rejects.toMatchObject({ kind: 'not_found' });
      await expect(remove(1, bob)).rejects.toMatchObject({ kind: 'not_found' });
      expect(await purge(5001, bob)).toEqual([uuid(2)]);
      expect(await get(1)).toMatchObject({ uploader: alice });
      expect(await get(1)).not.toHaveProperty('completedAt');
    });

    it('limits stored bytes, pending and completed ones', async () => {
      await reserve(1, storage(25));
      await complete(1);
      expect(await reserve(2, storage(25))).toEqual(reserved);
      const before = await snapshot();
      expect(await reserve(3, storage(25), 6)).toEqual(refused);
      expect(await snapshot()).toEqual(before);
      expect(await reserve(3, storage(25), 5)).toEqual(reserved);
    });

    it('limits pending uploads, not completed ones', async () => {
      await reserve(1, pending(2));
      await reserve(2, pending(2));
      const before = await snapshot();
      expect(await reserve(3, pending(2))).toEqual(refused);
      expect(await snapshot()).toEqual(before);
      await complete(1);
      expect(await reserve(3, pending(2))).toEqual(reserved);
    });

    it('limits the bytes reserved within each period, removed objects included', async () => {
      const limits = { ...open, periods: [day, { periodMs: 10_000, maxBytes: 40 }] };
      for (const n of [1, 2, 3]) await reserve(n, limits, 10, 5000);
      await remove(1);
      await complete(2);
      await remove(2);
      await purge();
      expect(await reserve(4, limits, 1, 5999)).toEqual(refused);
      expect(await get(4)).toBeUndefined();
      // The short period has passed, the long one holds 30 of 40.
      expect(await reserve(4, limits, 11, 6000)).toEqual(refused);
      expect(await reserve(4, limits, 10, 6000)).toEqual(reserved);
      expect(await reserve(5, limits, 1, 14_999)).toEqual(refused);
      expect(await reserve(5, limits, 30, 15_000)).toEqual(reserved);
    });

    it.each([
      ['storage', storage(20)],
      ['pending', pending(2)],
      ['period', { ...open, periods: [{ periodMs: 1000, maxBytes: 20 }] }],
    ])('never exceeds the %s limit in parallel', async (_, limits) => {
      for (const [user, reversed] of [
        [alice, false],
        [bob, true],
      ] as const) {
        const results = await settle(
          [1, 2, 3, 4].map((n) => () => reserve(n, limits, 10, 5000, user)),
          reversed,
        );
        const winners = results.map(
          (r) => r.status === 'fulfilled' && r.value.status === 'reserved',
        );
        expect(winners.filter(Boolean)).toHaveLength(2);
        for (const n of [1, 2, 3, 4]) {
          const wins = winners[n - 1];
          expect(results[n - 1]).toEqual({ ...done, value: wins ? reserved : refused });
          expect((await get(n, user)) !== undefined).toBe(wins);
        }
      }
    });

    it.each(orders)('reserves an object id once (reversed: %s)', async (reversed) => {
      const results = await settle(
        [10, 20].map((size) => () => reserve(1, open, size)),
        reversed,
      );
      const winner = results[0]?.status === 'fulfilled' ? 0 : 1;
      expect(results[winner]).toEqual({ ...done, value: reserved });
      expect(results[1 - winner]).toMatchObject({ reason: { kind: 'already_exists' } });
      expect(await get(1)).toMatchObject({ size: winner === 1 ? 20 : 10 });
      await remove(1);
      await expect(reserve(1)).rejects.toMatchObject({ kind: 'already_exists' });
      expect(await get(1)).toBeUndefined();
    });

    it.each([
      ['a fractional size', open, 1.5, 5000],
      ['an empty size', open, 0, 5000],
      ['a negative time', open, 10, -1],
      ['a negative storage limit', storage(-1), 10, 5000],
      ['a fractional pending limit', pending(0.5), 10, 5000],
      ['an empty period', { ...open, periods: [{ periodMs: 0, maxBytes: 1 }] }, 10, 5000],
      ['a NaN period limit', { ...open, periods: [{ periodMs: 1, maxBytes: NaN }] }, 10, 5000],
    ])('rejects %s and reserves nothing', async (_, limits, size, createdAt) => {
      await expect(reserve(1, limits, size, createdAt)).rejects.toBeInstanceOf(RangeError);
      expect(await get(1)).toBeUndefined();
      await expectStored(0);
    });

    it('completes an upload until it expires and repeats after that', async () => {
      await reserve(1);
      await reserve(2);
      await complete(1, 6000, 5000);
      await complete(1, 7000, 9000);
      expect(await get(1)).toMatchObject({ completedAt: 6000 });
      const before = await snapshot();
      await expect(complete(2, 6000, 5001)).rejects.toMatchObject({ kind: 'not_found' });
      await expect(complete(3)).rejects.toMatchObject({ kind: 'not_found' });
      expect(await snapshot()).toEqual(before);
    });

    it.each([
      ['completedAt', -1, 0],
      ['olderThan', 6000, NaN],
    ])('rejects a bad %s', async (_, completedAt, olderThan) => {
      await reserve(1);
      const before = await snapshot();
      await expect(complete(1, completedAt, olderThan)).rejects.toBeInstanceOf(RangeError);
      await expect(purge(-1)).rejects.toBeInstanceOf(RangeError);
      expect(await snapshot()).toEqual(before);
    });

    it('purges only uploads not completed and created before the cut-off', async () => {
      await reserve(1, open, 10, 1000);
      await reserve(2, open, 10, 1000);
      await reserve(3, open, 10, 2000);
      await complete(2);
      expect(await purge(1000)).toEqual([]);
      expect(await purge(2000)).toEqual([file]);
      expect(await get(1)).toBeUndefined();
      expect(await get(2)).toMatchObject({ completedAt: 6000 });
      expect(await get(3)).toBeDefined();
      await expect(complete(1)).rejects.toMatchObject({ kind: 'not_found' });
      await expect(remove(1)).rejects.toMatchObject({ kind: 'not_found' });
      await expectStored(20);
    });

    it('frees the quota of a deleted object, pending or completed', async () => {
      for (const n of [1, 2, 3]) await reserve(n);
      await complete(2);
      await remove(1);
      await remove(2);
      expect(await snapshot()).toEqual([undefined, undefined, expect.anything()]);
      await expect(complete(2)).rejects.toMatchObject({ kind: 'not_found' });
      await expectStored(10);
      await expect(remove(1)).rejects.toMatchObject({ kind: 'not_found' });
      expect(await purge()).toEqual([uuid(3)]);
      await expectStored(0);
      expect(await purge()).toEqual([]);
      await expectStored(0);
    });

    it.each(orders)('lets a completion or a purge win (reversed: %s)', async (reversed) => {
      await reserve(1);
      const [completion, purged] = await settle<unknown>(
        [() => complete(1), () => purge()],
        reversed,
      );
      if (completion?.status === 'rejected') {
        expect(purged).toEqual({ ...done, value: [file] });
        expect(completion).toMatchObject(notFound);
        expect(await get(1)).toBeUndefined();
        await expectStored(0);
      } else {
        expect(completion).toMatchObject(done);
        expect(purged).toEqual({ ...done, value: [] });
        expect(await get(1)).toMatchObject({ completedAt: 6000 });
        await expectStored(10);
      }
    });

    it.each(orders)('ends removed when completed beside a delete (%s)', async (reversed) => {
      await reserve(1);
      const [completion, deletion] = await settle([() => complete(1), () => remove(1)], reversed);
      expect(deletion).toMatchObject(done);
      expect(completion).toMatchObject(completion?.status === 'rejected' ? notFound : done);
      expect(await get(1)).toBeUndefined();
      await expectStored(0);
    });

    it.each(orders)('removes once for two deletes or purges (reversed: %s)', async (reversed) => {
      await reserve(1);
      await reserve(2, open, 10, 9000);
      const deletes = await settle([() => remove(1), () => remove(1)], reversed);
      const winner = deletes[0]?.status === 'fulfilled' ? 0 : 1;
      expect(deletes[winner]).toMatchObject(done);
      expect(deletes[1 - winner]).toMatchObject(notFound);
      await expectStored(10);
      const purges = await settle([() => purge(9001), () => purge(9001)], reversed);
      expect(purges).toEqual(
        expect.arrayContaining([
          { ...done, value: [uuid(2)] },
          { ...done, value: [] },
        ]),
      );
      expect(await get(2)).toBeUndefined();
      await expectStored(0);
    });

    it.each(orders)('removes once for a delete beside a purge (%s)', async (reversed) => {
      await reserve(1);
      await reserve(2, open, 10, 9000);
      const [deletion, purged] = await settle<unknown>([() => remove(1), () => purge()], reversed);
      const removedByPurge = deletion?.status === 'rejected';
      expect(await get(1)).toBeUndefined();
      expect(deletion).toMatchObject(removedByPurge ? notFound : done);
      expect(purged).toEqual({ ...done, value: removedByPurge ? [file] : [] });
      await expectStored(10);
    });
  });
}
