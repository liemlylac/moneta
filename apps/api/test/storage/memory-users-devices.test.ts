import { expect, it } from 'vitest';
import { userId } from '../../src/storage/keys.js';
import { createMemoryStorage } from '../../src/storage/memory/index.js';
import {
  assertTime,
  createMemoryUsers,
  createUserPartitions,
} from '../../src/storage/memory/users.js';
import { devicesSuite } from './conformance/devices.js';
import { account, alice, bob, usersSuite } from './conformance/users.js';

usersSuite(createMemoryStorage);
devicesSuite((hooks) => createMemoryStorage(hooks));

it('serialises writes per partition and carries on after a failed one', async () => {
  const partitions = createUserPartitions();
  const order: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const failed = partitions.write(alice, async () => {
    await gate;
    order.push('first');
    throw new Error('write failed');
  });
  const failure = expect(failed).rejects.toThrow('write failed');
  const next = partitions.write(alice, () => order.push('second'));
  await partitions.write(bob, () => order.push('other'));
  release();
  await failure;
  await next;
  expect(order).toEqual(['other', 'first', 'second']);
});

it('finds only existing, undeleted partitions', async () => {
  const partitions = createUserPartitions();
  const missing = userId('u_' + 'c'.repeat(25) + 'i');
  const users = createMemoryUsers(partitions);
  await users.create(account());
  expect(partitions.live(alice).user.userId).toBe(alice);
  expect(() => partitions.live(missing)).toThrow('not_found');
  await users.markDeleted(alice, 0);
  expect(() => partitions.live(alice)).toThrow('not_found');
});

it.each([-1, 1.5, NaN, Infinity])('refuses the timestamp %s', (at) => {
  expect(() => {
    assertTime(at);
  }).toThrow(RangeError);
});
