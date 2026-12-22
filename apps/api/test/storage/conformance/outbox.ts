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
