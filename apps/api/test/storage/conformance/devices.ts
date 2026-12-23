import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deviceId, type UserId } from '../../../src/storage/keys.js';
import type { Devices, NewDevice } from '../../../src/storage/ports/devices.js';
import type { StorageHandle } from '../../../src/storage/storage.js';
import { account, alice, bob, bytes, plain } from './users.js';

const uuid = (n: number) => deviceId(`00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
const phone = uuid(1);
const laptop = uuid(2);
const device = (id = phone, key = 1, cert = key + 100): NewDevice => ({
  deviceId: id,
  publicKey: bytes(key, 65),
  certificate: bytes(cert, 200),
});
const flipped = (token: Uint8Array, index: number) =>
  token.map((byte, i) => (i === index ? byte ^ 1 : byte));
const revokedEvent = (user: UserId) => ({
  kind: 'device_revoked',
  payload: { deviceId: phone },
  id: { kind: 'user', key: user, localId: expect.any(String) as string },
});

export type DeviceHooks = { onAppend?: () => Promise<void> };

export function devicesSuite(
  factory: (hooks: DeviceHooks) => StorageHandle | Promise<StorageHandle>,
): void {
  describe('devices', () => {
    let handle: StorageHandle;
    let devices: Devices;
    let onAppend: () => Promise<void>;
    beforeEach(async () => {
      onAppend = async () => {};
      handle = await factory({ onAppend: () => onAppend() });
      devices = handle.storage.devices;
      await handle.storage.users.create(account(alice));
      await handle.storage.users.create(account(bob, 2));
    });
    afterEach(() => handle.close());

    const events = (key = alice) => handle.storage.outbox.claim({ kind: 'user', key }, 10, 60_000);
    const stored = async (user = alice) =>
      (await devices.list(user))
        .map((row) => ({
          ...row,
          publicKey: plain(row.publicKey),
          certificate: plain(row.certificate),
        }))
        .sort((a, b) => a.deviceId.localeCompare(b.deviceId));
    const row = (id = phone, key = 1, cert = key + 100) => ({
      deviceId: id,
      publicKey: plain(bytes(key, 65)),
      certificate: plain(bytes(cert, 200)),
    });
    const family = async (id = phone, user = alice, token = 1) =>
      devices.createFamily(user, id, bytes(token));
    const rotate = (familyId: string, from: number, to: number, user = alice) =>
      devices.rotate(user, familyId, bytes(from), bytes(to));

    it('registers devices per user and returns copies', async () => {
      const input = device();
      await devices.register(alice, input);
      input.publicKey.fill(9);
      input.certificate.fill(9);
      await devices.register(alice, device(laptop, 2));
      (await devices.get(alice, phone))?.publicKey.fill(8);
      (await devices.list(alice))[0]?.certificate.fill(8);
      expect(await stored()).toStrictEqual([row(), row(laptop, 2)]);
      expect(await devices.get(alice, laptop)).toMatchObject({ deviceId: laptop });
      expect(await devices.isRevoked(alice, phone)).toBe(false);
      expect(await devices.list(bob)).toEqual([]);
      expect(await devices.get(bob, phone)).toBeUndefined();
      await devices.register(bob, device());
      expect(await stored(bob)).toEqual([row()]);
    });

    it('keeps users with the same device ID apart', async () => {
      await devices.register(alice, device(phone, 1));
      await devices.register(bob, device(phone, 2));
      const [own, others] = [await family(), await family(phone, bob)];
      const check = async (
        user: UserId,
        expected: ReturnType<typeof row> & { revokedAt?: number },
      ) => {
        const found = await devices.get(user, phone);
        expect(
          found && {
            ...found,
            publicKey: plain(found.publicKey),
            certificate: plain(found.certificate),
          },
        ).toStrictEqual(expected);
        expect(await stored(user)).toStrictEqual([expected]);
        expect(await devices.isRevoked(user, phone)).toBe('revokedAt' in expected);
      };
      await check(alice, row(phone, 1));
      await check(bob, row(phone, 2));
      await devices.revoke(alice, phone, 5);
      await check(alice, { ...row(phone, 1), revokedAt: 5 });
      await check(bob, row(phone, 2));
      expect(await rotate(own, 1, 2)).toBe('revoked');
      expect(await rotate(others, 1, 2, bob)).toBe('rotated');
      expect(await events()).toEqual([revokedEvent(alice)]);
      expect(await events(bob)).toEqual([]);
      await devices.revoke(bob, phone, 6);
      await check(alice, { ...row(phone, 1), revokedAt: 5 });
      await check(bob, { ...row(phone, 2), revokedAt: 6 });
      expect(await rotate(others, 2, 3, bob)).toBe('revoked');
      expect(await events(bob)).toEqual([revokedEvent(bob)]);
    });

    it.each([
      ['device ID', device(phone, 1), device(phone, 2)],
      ['public key', device(phone, 1), device(laptop, 1, 102)],
    ])('lets one of two concurrent registrations of one %s win', async (_, first, second) => {
      const inputs = [first, second];
      const results = await Promise.allSettled(
        inputs.map((input) => devices.register(alice, input)),
      );
      expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
      expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
        reason: { kind: 'already_exists' },
      });
      const winner = inputs[results.findIndex(({ status }) => status === 'fulfilled')];
      expect(await stored()).toStrictEqual([
        winner && {
          deviceId: winner.deviceId,
          publicKey: plain(winner.publicKey),
          certificate: plain(winner.certificate),
        },
      ]);
    });

    it('revokes a device with its families and one outbox entry, however often', async () => {
      await devices.register(alice, device());
      await devices.register(alice, device(laptop, 2));
      const [first, second, other] = [await family(), await family(), await family(laptop)];
      await Promise.all([devices.revoke(alice, phone, 5), devices.revoke(alice, phone, 5)]);
      await devices.revoke(alice, phone, 9);
      expect(await stored()).toEqual([{ ...row(), revokedAt: 5 }, row(laptop, 2)]);
      expect(await devices.isRevoked(alice, phone)).toBe(true);
      expect(await rotate(first, 1, 2)).toBe('revoked');
      expect(await rotate(second, 1, 2)).toBe('revoked');
      expect(await rotate(other, 1, 2)).toBe('rotated');
      expect(await events()).toEqual([revokedEvent(alice)]);
      await expect(family()).rejects.toMatchObject({ kind: 'not_found' });
      for (const input of [device(phone, 3), device(uuid(3), 1)]) {
        await expect(devices.register(alice, input)).rejects.toMatchObject({
          kind: 'already_exists',
        });
      }
      expect(await devices.list(alice)).toHaveLength(2);
    });

    it('stores nothing when the outbox append fails, and loses no event on retry', async () => {
      await devices.register(alice, device());
      const id = await family();
      onAppend = async () => {
        expect(await stored()).toEqual([row()]);
        throw new Error('append failed');
      };
      await expect(devices.revoke(alice, phone, 5)).rejects.toThrow('append failed');
      expect(await stored()).toEqual([row()]);
      expect(await rotate(id, 1, 2)).toBe('rotated');
      expect(await handle.storage.outbox.listPending(10)).toEqual([]);
      onAppend = async () => {};
      await devices.revoke(alice, phone, 6);
      expect(await stored()).toEqual([{ ...row(), revokedAt: 6 }]);
      expect(await rotate(id, 2, 3)).toBe('revoked');
      expect(await events()).toEqual([revokedEvent(alice)]);
    });

    it('leaves no live family when a revocation races with family calls', async () => {
      await devices.register(alice, device());
      const id = await family();
      const [, rotated, created] = await Promise.allSettled([
        devices.revoke(alice, phone, 5),
        rotate(id, 1, 2),
        family(),
      ]);
      expect(rotated.status).toBe('fulfilled');
      expect(await rotate(id, 2, 3)).toBe('revoked');
      if (created.status === 'fulfilled') {
        expect(await rotate(created.value, 1, 2)).toBe('revoked');
      } else expect(created.reason).toMatchObject({ kind: 'not_found' });
    });

    it('rejects unknown devices, other users and bad times without changing state', async () => {
      await devices.register(alice, device());
      const id = await family();
      for (const call of [
        () => devices.revoke(bob, phone, 5),
        () => devices.revoke(alice, laptop, 5),
        () => family(laptop),
        () => family(phone, bob),
        () => devices.touch(bob, id, 5),
      ]) {
        await expect(call()).rejects.toMatchObject({ kind: 'not_found' });
      }
      await expect(devices.revoke(alice, phone, NaN)).rejects.toBeInstanceOf(RangeError);
      await expect(devices.touch(alice, id, 1.5)).rejects.toBeInstanceOf(RangeError);
      expect(await stored()).toEqual([row()]);
      expect(await handle.storage.outbox.listPending(10)).toEqual([]);
      expect(await rotate(id, 1, 2)).toBe('rotated');
    });

    it('never rotates a family for a user who does not own it', async () => {
      await devices.register(alice, device());
      await devices.register(bob, device());
      const id = await family();
      const own = await family(phone, bob);
      expect(own).not.toBe(id);
      for (const token of [1, 7]) {
        await expect(rotate(id, token, 2, bob)).rejects.toMatchObject({ kind: 'not_found' });
      }
      expect(await rotate(id, 1, 2)).toBe('rotated');
      expect(await rotate(own, 1, 2, bob)).toBe('rotated');
    });

    it('revokes the family when two calls present one token', async () => {
      await devices.register(alice, device());
      const id = await family();
      const results = await Promise.all([rotate(id, 1, 2), rotate(id, 1, 3)]);
      expect([...results].sort()).toEqual(['reuse_detected', 'rotated']);
      for (const token of [1, 2, 3]) expect(await rotate(id, token, 4)).toBe('revoked');
    });

    it('lets one of many concurrent calls with one token rotate', async () => {
      await devices.register(alice, device());
      const id = await family();
      const next = [2, 3, 4, 5, 6];
      const results = await Promise.all(next.map((to) => rotate(id, 1, to)));
      expect(results.filter((result) => result === 'rotated')).toHaveLength(1);
      for (const token of [1, ...next]) expect(await rotate(id, token, 7)).toBe('revoked');
    });

    it.each([0, 15, 31])('tells apart token hashes that differ only in byte %i', async (index) => {
      await devices.register(alice, device());
      const current = bytes(1);
      const other = flipped(current, index);
      const [unknown, stale] = [await family(), await family()];
      expect(await devices.rotate(alice, unknown, other, bytes(2))).toBe('reuse_detected');
      expect(await rotate(unknown, 1, 2)).toBe('revoked');
      expect(await devices.rotate(alice, stale, current, other)).toBe('rotated');
      expect(await devices.rotate(alice, stale, current, bytes(2))).toBe('reuse_detected');
      expect(await devices.rotate(alice, stale, other, bytes(3))).toBe('revoked');
    });

    it('revokes only the reused family when a stale token returns', async () => {
      await devices.register(alice, device());
      const [id, other] = [await family(), await family()];
      expect(await rotate(id, 1, 2)).toBe('rotated');
      expect(await rotate(id, 2, 3)).toBe('rotated');
      expect(await rotate(id, 1, 4)).toBe('reuse_detected');
      expect(await rotate(id, 3, 4)).toBe('revoked');
      expect(await rotate(other, 1, 2)).toBe('rotated');
      expect(await devices.isRevoked(alice, phone)).toBe(false);
    });

    it('copies token hashes and refuses to rotate to the same one', async () => {
      await devices.register(alice, device());
      const [first, next] = [bytes(1), bytes(2)];
      const id = await devices.createFamily(alice, phone, first);
      first.fill(9);
      await expect(rotate(id, 1, 1)).rejects.toBeInstanceOf(RangeError);
      expect(await devices.rotate(alice, id, bytes(1), next)).toBe('rotated');
      next.fill(9);
      expect(await rotate(id, 2, 3)).toBe('rotated');
    });

    it('records the last use of a live family only forwards', async () => {
      await devices.register(alice, device());
      const id = await family();
      await devices.touch(alice, id, 10);
      await devices.touch(alice, id, 7);
      expect(await stored()).toEqual([{ ...row(), lastActiveAt: 10 }]);
      await devices.revoke(alice, phone, 11);
      await devices.touch(alice, id, 12);
      expect(await stored()).toEqual([{ ...row(), lastActiveAt: 10, revokedAt: 11 }]);
    });

    it('gives a deleted account no new access but still revokes', async () => {
      await devices.register(alice, device());
      const id = await family();
      await handle.storage.users.markDeleted(alice, 4);
      await expect(devices.register(alice, device(laptop, 2))).rejects.toMatchObject({
        kind: 'not_found',
      });
      await expect(family()).rejects.toMatchObject({ kind: 'not_found' });
      expect(await rotate(id, 1, 2)).toBe('revoked');
      await devices.touch(alice, id, 4);
      expect(await stored()).toStrictEqual([row()]);
      await devices.revoke(alice, phone, 5);
      expect(await devices.isRevoked(alice, phone)).toBe(true);
    });
  });
}
