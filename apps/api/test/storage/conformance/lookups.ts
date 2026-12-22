import { expect, it } from 'vitest';
import { emailHash, userId, username } from '../../../src/storage/index.js';
import type { Context } from './harness.js';

const alice = userId('u_' + 'a'.repeat(26));
const bob = userId('u_' + 'b'.repeat(25) + 'e');
const name = username('alice');
const email = emailHash('A'.repeat(43));

export function lookupsSuite(ctx: Context): void {
  it('allows exactly one concurrent insert for a username', async () => {
    const { lookups } = ctx().storage;
    expect(await lookups.get('username', name)).toBeUndefined();
    const results = await Promise.allSettled([
      lookups.insertIfAbsent('username', name, alice),
      lookups.insertIfAbsent('username', name, bob),
    ]);
    const winner = results.findIndex((result) => result.status === 'fulfilled');
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results[1 - winner]).toMatchObject({ reason: { kind: 'already_exists' } });
    expect(await lookups.get('username', name)).toBe(winner === 0 ? alice : bob);
  });

  it('allows exactly one concurrent claim of a released, expired username', async () => {
    const { lookups } = ctx().storage;
    const carol = userId('u_' + 'c'.repeat(25) + 'i');
    await lookups.insertIfAbsent('username', name, alice);
    await lookups.delete('username', name, alice, 0);
    const claimants = [bob, carol];
    const results = await Promise.allSettled(
      claimants.map((claimant) => lookups.insertIfAbsent('username', name, claimant)),
    );
    const winner = results.findIndex((result) => result.status === 'fulfilled');
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results[1 - winner]).toMatchObject({ reason: { kind: 'already_exists' } });
    expect(await lookups.get('username', name)).toBe(claimants[winner]);
  });

  it('ignores a delete of an expired released name from any user', async () => {
    const { lookups } = ctx().storage;
    await lookups.insertIfAbsent('username', name, alice);
    await lookups.delete('username', name, alice, 0);
    await expect(lookups.delete('username', name, bob, 0)).resolves.toBeUndefined();
    await expect(lookups.delete('username', name, alice, 0)).resolves.toBeUndefined();
    expect(await lookups.get('username', name)).toBeUndefined();
  });

  it.each([-1, 1.5, NaN, Infinity])('rejects releasedUntil %s', async (releasedUntil) => {
    const { lookups } = ctx().storage;
    await lookups.insertIfAbsent('username', name, alice);
    await expect(lookups.delete('username', name, alice, releasedUntil)).rejects.toBeInstanceOf(
      RangeError,
    );
    expect(await lookups.get('username', name)).toBe(alice);
  });

  it('hides a released name while reserving it for its owner', async () => {
    const { lookups } = ctx().storage;
    await lookups.insertIfAbsent('username', name, alice);
    await expect(lookups.delete('username', name, bob, 0)).rejects.toMatchObject({
      kind: 'conflict',
    });
    expect(await lookups.get('username', name)).toBe(alice);
    await lookups.delete('username', name, alice, Date.now() + 60_000);
    await lookups.delete('username', name, alice, 0);
    expect(await lookups.get('username', name)).toBeUndefined();
    await expect(lookups.insertIfAbsent('username', name, bob)).rejects.toMatchObject({
      kind: 'already_exists',
    });
    await lookups.insertIfAbsent('username', name, alice);
    expect(await lookups.get('username', name)).toBe(alice);
    await lookups.delete('username', name, alice, 0);
    await lookups.insertIfAbsent('username', name, bob);
    expect(await lookups.get('username', name)).toBe(bob);
  });

  it('deletes email lookups only for the expected owner and allows reuse', async () => {
    const { lookups } = ctx().storage;
    await lookups.insertIfAbsent('email_hash', email, alice);
    await expect(lookups.insertIfAbsent('email_hash', email, alice)).rejects.toMatchObject({
      kind: 'already_exists',
    });
    await expect(lookups.delete('email_hash', email, bob)).rejects.toMatchObject({
      kind: 'conflict',
    });
    expect(await lookups.get('email_hash', email)).toBe(alice);
    await lookups.delete('email_hash', email, alice);
    await lookups.delete('email_hash', email, alice);
    expect(await lookups.get('email_hash', email)).toBeUndefined();
    await lookups.insertIfAbsent('email_hash', email, bob);
    expect(await lookups.get('email_hash', email)).toBe(bob);
  });
}
