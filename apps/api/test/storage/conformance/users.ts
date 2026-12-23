import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { emailHash, userId } from '../../../src/storage/keys.js';
import type { NewUser, User, Users } from '../../../src/storage/ports/users.js';
import type { StorageHandle } from '../../../src/storage/storage.js';

export const alice = userId('u_' + 'a'.repeat(26));
export const bob = userId('u_' + 'b'.repeat(25) + 'e');
export const bytes = (fill: number, length = 32) => new Uint8Array(length).fill(fill);
// Adapters may return any Uint8Array subclass.
export const plain = (value: Uint8Array | undefined) => value && Array.from(value);
export const account = (userId = alice, fill = 1): NewUser => ({
  userId,
  emailHash: emailHash('A'.repeat(43)),
  opaqueRecord: bytes(fill, 192),
});

export function usersSuite(factory: () => StorageHandle | Promise<StorageHandle>): void {
  describe('users', () => {
    let handle: StorageHandle;
    let users: Users;
    beforeEach(async () => {
      handle = await factory();
      users = handle.storage.users;
    });
    afterEach(() => handle.close());
    const stored = async (id = alice) => {
      const user = await users.get(id);
      return user && { ...user, opaqueRecord: plain(user.opaqueRecord) };
    };
    const initial = { ...account(), opaqueRecord: plain(bytes(1, 192)), version: 1 };

    it('accepts password material only as opaque bytes', () => {
      expectTypeOf<keyof User>().toEqualTypeOf<
        'userId' | 'emailHash' | 'opaqueRecord' | 'version' | 'deletedAt'
      >();
      expectTypeOf<NewUser['opaqueRecord']>().toEqualTypeOf<Uint8Array>();
      expectTypeOf<Parameters<Users['setOpaqueRecord']>[2]>().toEqualTypeOf<Uint8Array>();
    });

    it('lets one of two concurrent creates win and keeps its record', async () => {
      expect(await users.get(alice)).toBeUndefined();
      const results = await Promise.allSettled([1, 2].map((n) => users.create(account(alice, n))));
      const winner = results.findIndex(({ status }) => status === 'fulfilled');
      expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
      expect(results[1 - winner]).toMatchObject({ reason: { kind: 'already_exists' } });
      expect((await stored())?.opaqueRecord).toEqual(plain(bytes(winner + 1, 192)));
      expect(await users.get(bob)).toBeUndefined();
    });

    it('copies what it stores and returns, and stores no other field', async () => {
      const user = { ...account(), password: 'never stored' };
      await users.create(user);
      user.opaqueRecord.fill(9);
      (await users.get(alice))?.opaqueRecord.fill(8);
      expect(await stored()).toStrictEqual(initial);
    });

    it('replaces the OPAQUE record only at the current version', async () => {
      await users.create(account());
      const results = await Promise.allSettled(
        [2, 3].map((n) => users.setOpaqueRecord(alice, 1, bytes(n, 192))),
      );
      const winner = results.findIndex(({ status }) => status === 'fulfilled');
      expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
      expect(results[1 - winner]).toMatchObject({ reason: { kind: 'conflict' } });
      const after = { ...initial, opaqueRecord: plain(bytes(winner + 2, 192)), version: 2 };
      await expect(users.setOpaqueRecord(alice, 1, bytes(4))).rejects.toMatchObject({
        kind: 'conflict',
      });
      await expect(users.setOpaqueRecord(bob, 1, bytes(4))).rejects.toMatchObject({
        kind: 'not_found',
      });
      expect(await stored()).toEqual(after);
      expect(await users.get(bob)).toBeUndefined();
    });

    it('marks an account deleted once and freezes it', async () => {
      await expect(users.markDeleted(alice, 5)).rejects.toMatchObject({ kind: 'not_found' });
      await users.create(account());
      await expect(users.markDeleted(alice, -1)).rejects.toBeInstanceOf(RangeError);
      expect(await stored()).toEqual(initial);
      await users.markDeleted(alice, 5);
      await users.markDeleted(alice, 6);
      await expect(users.setOpaqueRecord(alice, 1, bytes(2))).rejects.toMatchObject({
        kind: 'not_found',
      });
      await expect(users.create(account())).rejects.toMatchObject({ kind: 'already_exists' });
      expect(await stored()).toEqual({ ...initial, deletedAt: 5 });
    });
  });
}
