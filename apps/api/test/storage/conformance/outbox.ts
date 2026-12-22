import { expect, it, vi } from 'vitest';
import { spaceId, userId } from '../../../src/storage/index.js';
import type { OutboxPartition } from '../../../src/storage/index.js';
import type { Context } from './harness.js';

const space = { kind: 'space', key: spaceId('00000000-0000-7000-8000-000000000001') } as const;
const user = { kind: 'user', key: userId('u_' + 'a'.repeat(26)) } as const;
const event = { kind: 'index', payload: { revision: 1 } };
const lease = 60_000;

export function outboxSuite(ctx: Context): void {
  it('claims each entry once across competing consumers and respects the limit', async () => {
    const {
      storage: { outbox },
      outboxWriter,
    } = ctx();
    const ids = await Promise.all([
      outboxWriter.append(space, event),
      outboxWriter.append(space, event),
    ]);
    const claims = await Promise.all([
      outbox.claim(space, 1, lease),
      outbox.claim(space, 1, lease),
    ]);
    expect(claims.map((entries) => entries.length)).toEqual([1, 1]);
    expect(claims.flat()).toEqual(expect.arrayContaining(ids.map((id) => ({ ...event, id }))));
    expect(await outbox.claim(space, 2, lease)).toEqual([]);
  });

  it('never hands one entry to two of many competing consumers', async () => {
    const {
      storage: { outbox },
      outboxWriter,
    } = ctx();
    const appended = await Promise.all(
      Array.from({ length: 40 }, () => outboxWriter.append(space, event)),
    );
    const claimed: string[] = [];
    for (let round = 0; round < 3; round += 1) {
      const claims = await Promise.all(
        Array.from({ length: 8 }, () => outbox.claim(space, 3, lease)),
      );
      claimed.push(...claims.flat().map((entry) => entry.id.localId));
    }
    expect(claimed.sort()).toEqual(appended.map((id) => id.localId).sort());
  });

  it('lists partitions with unprocessed, unleased entries, oldest entry first', async () => {
    const {
      storage: { outbox },
      outboxWriter,
    } = ctx();
    expect(await outbox.listPending(10)).toEqual([]);
    const first = await outboxWriter.append(space, event);
    await outboxWriter.append(user, event);
    await outboxWriter.append(space, event);
    expect(await outbox.listPending(10)).toEqual([space, user]);
    await outbox.ack(first);
    expect(await outbox.listPending(10)).toEqual([user, space]);
    expect(await outbox.listPending(1)).toEqual([user]);
    expect(await outbox.listPending(0)).toEqual([]);
    const [leased] = await outbox.claim(user, 1, lease);
    expect(await outbox.listPending(10)).toEqual([space]);
    await outbox.claim(space, 1, 1);
    await vi.waitFor(async () => {
      expect(await outbox.listPending(10)).toEqual([space]);
    });
    if (!leased) throw new Error('expected a claimed entry');
    await outbox.ack(leased.id);
    expect(await outbox.listPending(10)).toEqual([space]);
  });

  it('counts the processed entries it purges, only in the given partition', async () => {
    const {
      storage: { outbox },
      outboxWriter,
    } = ctx();
    const done = [
      await outboxWriter.append(space, event),
      await outboxWriter.append(space, event),
      await outboxWriter.append(user, event),
    ];
    await outboxWriter.append(space, event);
    await Promise.all(done.map((id) => outbox.ack(id)));
    expect(await outbox.purgeProcessed(space, 0)).toBe(0);
    expect(await outbox.purgeProcessed(space, Date.now() + lease)).toBe(2);
    expect(await outbox.purgeProcessed(space, Date.now() + lease)).toBe(0);
    expect(await outbox.purgeProcessed(user, Date.now() + lease)).toBe(1);
    expect(await outbox.claim(space, 10, lease)).toHaveLength(1);
  });

  it.each([
    [-1, lease],
    [1.5, lease],
    [1, 0],
    [1, NaN],
  ])('rejects claim limit %s and lease %s', async (limit, leaseMs) => {
    const { outbox } = ctx().storage;
    await expect(outbox.claim(space, limit, leaseMs)).rejects.toBeInstanceOf(RangeError);
  });

  it.each([-1, 1.5, NaN])('rejects listPending limit %s', async (limit) => {
    await expect(ctx().storage.outbox.listPending(limit)).rejects.toBeInstanceOf(RangeError);
  });

  it('reclaims expired leases and accepts an ack for a reclaimed id', async () => {
    const {
      storage: { outbox },
      outboxWriter,
    } = ctx();
    const id = await outboxWriter.append(space, event);
    expect(await outbox.claim(space, 1, 1)).toEqual([{ ...event, id }]);
    await vi.waitFor(async () => {
      expect(await outbox.claim(space, 1, 1)).toEqual([{ ...event, id }]);
    });
    await outbox.ack(id);
    await outbox.ack(id);
    const afterLease = Date.now() + 1;
    await vi.waitFor(
      () => {
        expect(Date.now()).toBeGreaterThanOrEqual(afterLease);
      },
      { interval: 5 },
    );
    expect(await outbox.claim(space, 1, lease)).toEqual([]);
  });

  it('routes acks and purges by source partition and leaves pending entries claimable', async () => {
    const {
      storage: { outbox },
      outboxWriter,
    } = ctx();
    const seed = (partition: OutboxPartition) => outboxWriter.append(partition, event);
    const done = await seed(space);
    const other = await seed(user);
    expect(await outbox.claim(space, 0, lease)).toEqual([]);
    await outbox.ack({ ...done, localId: '999999' });
    expect(await outbox.claim(space, 1, lease)).toEqual([{ ...event, id: done }]);
    const pending = await seed(space);
    await outbox.ack(done);
    await outbox.purgeProcessed(space, 0);
    await outbox.purgeProcessed(space, Date.now() + lease);
    await outbox.ack(done);
    expect(await outbox.claim(space, 2, lease)).toEqual([{ ...event, id: pending }]);
    expect(await outbox.claim(user, 2, lease)).toEqual([{ ...event, id: other }]);
  });
}
