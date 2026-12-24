import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { type EmailHash, emailHash, type UserId, userId } from '../../../src/storage/keys.js';
import type { NewUser, Users } from '../../../src/storage/ports/users.js';
import type { StorageHandle } from '../../../src/storage/storage.js';

export const alice = userId('u_' + 'a'.repeat(26));
export const bob = userId('u_' + 'b'.repeat(25) + 'e');
// Every position is above 0x7f and differs between seeds below 128.
export const bytes = (seed: number, length = 32) =>
  Uint8Array.from({ length }, (_, i) => 0x80 | ((seed * 37 + i) & 0x7f));
// Adapters may return any Uint8Array subclass.
export const plain = (value: Uint8Array | undefined) => value && Array.from(value);
export const account = (userId = alice, fill = 1): NewUser => ({
  userId,
  emailHash: emailHash((userId === alice ? 'A' : 'E').repeat(43)),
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
      // toEqualTypeOf tells an intersection from the same object written flat.
      type Flat<T> = T extends object ? { [K in keyof T]: T[K] } : T;
      type Input = { userId: UserId; emailHash: EmailHash; opaqueRecord?: Uint8Array };
      type Output = {
        userId: UserId;
        emailHash: EmailHash;
        opaqueRecord?: Uint8Array;
        version: number;
        deletedAt?: number;
      };
      expectTypeOf<Parameters<Users['create']>>().toEqualTypeOf<[user: Input]>();
      expectTypeOf<Parameters<Users['get']>>().toEqualTypeOf<[userId: UserId]>();
      expectTypeOf<Parameters<Users['setOpaqueRecord']>>().toEqualTypeOf<
        [userId: UserId, expectedVersion: number, record: Uint8Array]
      >();
      expectTypeOf<Parameters<Users['markDeleted']>>().toEqualTypeOf<
        [userId: UserId, at: number]
      >();
      expectTypeOf<Awaited<ReturnType<Users['create']>>>().toBeVoid();
      expectTypeOf<Flat<Awaited<ReturnType<Users['get']>>>>().toEqualTypeOf<Output | undefined>();
      expectTypeOf<Awaited<ReturnType<Users['setOpaqueRecord']>>>().toBeVoid();
      expectTypeOf<Awaited<ReturnType<Users['markDeleted']>>>().toBeVoid();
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
      user.opaqueRecord?.fill(9);
      (await users.get(alice))?.opaqueRecord?.fill(8);
      expect(await stored()).toStrictEqual(initial);
    });

    it('keeps each account apart', async () => {
      await users.create(account(alice, 1));
      await users.create(account(bob, 2));
      const other = { ...account(bob), opaqueRecord: plain(bytes(2, 192)), version: 1 };
      expect(await stored()).toStrictEqual(initial);
      expect(await stored(bob)).toStrictEqual(other);
      await users.setOpaqueRecord(alice, 1, bytes(3, 192));
      await users.markDeleted(alice, 5);
      expect(await stored()).toStrictEqual({
        ...initial,
        opaqueRecord: plain(bytes(3, 192)),
        version: 2,
        deletedAt: 5,
      });
      expect(await stored(bob)).toStrictEqual(other);
    });

    it('replaces the OPAQUE record only at the current version', async () => {
      await users.create(account());
      await expect(users.setOpaqueRecord(alice, 2, bytes(4, 192))).rejects.toMatchObject({
        kind: 'conflict',
      });
      expect(await stored()).toEqual(initial);
      const results = await Promise.allSettled(
        [2, 3].map((n) => users.setOpaqueRecord(alice, 1, bytes(n, 192))),
      );
      const winner = results.findIndex(({ status }) => status === 'fulfilled');
      expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
      expect(results[1 - winner]).toMatchObject({ reason: { kind: 'conflict' } });
      const after = { ...initial, opaqueRecord: plain(bytes(winner + 2, 192)), version: 2 };
      await expect(users.setOpaqueRecord(alice, 1, bytes(4, 192))).rejects.toMatchObject({
        kind: 'conflict',
      });
      await expect(users.setOpaqueRecord(bob, 1, bytes(4, 192))).rejects.toMatchObject({
        kind: 'not_found',
      });
      expect(await stored()).toEqual(after);
      const next = bytes(5, 192);
      await users.setOpaqueRecord(alice, 2, next);
      next.fill(9);
      expect(await stored()).toEqual({ ...after, opaqueRecord: plain(bytes(5, 192)), version: 3 });
      expect(await users.get(bob)).toBeUndefined();
    });

    it('creates an account without an OPAQUE record and adds the first one', async () => {
      const { userId, emailHash } = account();
      await users.create({ userId, emailHash });
      expect(await users.get(alice)).toStrictEqual({ userId, emailHash, version: 1 });
      await expect(users.setOpaqueRecord(alice, 2, bytes(1, 192))).rejects.toMatchObject({
        kind: 'conflict',
      });
      await users.setOpaqueRecord(alice, 1, bytes(1, 192));
      expect(await stored()).toStrictEqual({ ...initial, version: 2 });
    });

    it('marks an account deleted once and freezes it', async () => {
      await expect(users.markDeleted(alice, 5)).rejects.toMatchObject({ kind: 'not_found' });
      await users.create(account());
      await expect(users.markDeleted(alice, -1)).rejects.toBeInstanceOf(RangeError);
      expect(await stored()).toEqual(initial);
      await users.markDeleted(alice, 5);
      await users.markDeleted(alice, 6);
      await expect(users.setOpaqueRecord(alice, 1, bytes(2, 192))).rejects.toMatchObject({
        kind: 'not_found',
      });
      await expect(users.create(account())).rejects.toMatchObject({ kind: 'already_exists' });
      expect(await stored()).toEqual({ ...initial, deletedAt: 5 });
    });
  });
}
