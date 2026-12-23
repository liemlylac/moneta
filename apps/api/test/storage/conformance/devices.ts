import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deviceId, type UserId, userId } from '../../../src/storage/keys.js';
import type { Devices, NewDevice } from '../../../src/storage/ports/devices.js';
import type { StorageHandle } from '../../../src/storage/storage.js';
import { account, alice, bob, bytes, plain } from './users.js';

const uuid = (n: number) => deviceId(`00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
const phone = uuid(1);
const laptop = uuid(2);
const publicKey = (seed: number) => Uint8Array.of(4, ...bytes(seed, 64));
const jkt = bytes(90);
const device = (id = phone, key = 1, cert = key + 100): NewDevice => ({
  deviceId: id,
  publicKey: publicKey(key),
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
          ...(row.revocation && { revocation: plain(row.revocation) }),
        }))
        .sort((a, b) => a.deviceId.localeCompare(b.deviceId));
    const row = (id = phone, key = 1, cert = key + 100) => ({
      deviceId: id,
      publicKey: plain(publicKey(key)),
      certificate: plain(bytes(cert, 200)),
    });
    const revoked = (at: number) => ({ revokedAt: at, revocation: plain(bytes(50, 64)) });
    const revoke = (user: UserId, id: typeof phone, at: number) =>
      devices.revoke(user, id, bytes(50, 64), at);
    const register = (user: UserId, input: NewDevice, cap = 5, from?: string, at = 1) =>
      devices.register(user, input, cap, from === undefined ? undefined : { familyId: from, at });
    const family = (id = phone, user = alice, token = 1) =>
      devices.createFamily(user, { jkt, deviceId: id }, bytes(token));
    const provisional = (token = 40) =>
      devices.createFamily(alice, { jkt, endsAt: 100 }, bytes(token));
    const rotate = (familyId: string, from: number, to: number, user = alice, at = 1, key = jkt) =>
      devices.rotate(user, familyId, {
        jkt: key,
        presentedHash: bytes(from),
        newHash: bytes(to),
        at,
      });
    const registered = { status: 'registered' };
    const notFound = { kind: 'not_found' };

    it('registers devices per user and returns copies', async () => {
      const input = device();
      await register(alice, input);
      input.publicKey.fill(9);
      input.certificate.fill(9);
      await register(alice, device(laptop, 2));
      (await devices.get(alice, phone))?.publicKey.fill(8);
      (await devices.list(alice))[0]?.certificate.fill(8);
      expect(await stored()).toStrictEqual([row(), row(laptop, 2)]);
      expect(await devices.get(alice, laptop)).toMatchObject({ deviceId: laptop });
      expect(await devices.isRevoked(alice, phone)).toBe(false);
      expect(await devices.list(bob)).toEqual([]);
      expect(await devices.get(bob, phone)).toBeUndefined();
      await register(bob, device());
      expect(await stored(bob)).toEqual([row()]);
    });

    it('keeps users with the same device ID apart', async () => {
      await register(alice, device(phone, 1));
      await register(bob, device(phone, 2));
      const [own, others] = [await family(), await family(phone, bob, 11)];
      const check = async (
        user: UserId,
        expected: ReturnType<typeof row> & Partial<ReturnType<typeof revoked>>,
      ) => {
        const found = await devices.get(user, phone);
        expect(
          found && {
            ...found,
            publicKey: plain(found.publicKey),
            certificate: plain(found.certificate),
            ...(found.revocation && { revocation: plain(found.revocation) }),
          },
        ).toStrictEqual(expected);
        expect(await stored(user)).toStrictEqual([expected]);
        expect(await devices.isRevoked(user, phone)).toBe('revokedAt' in expected);
      };
      await check(alice, row(phone, 1));
      await check(bob, row(phone, 2));
      await revoke(alice, phone, 5);
      await check(alice, { ...row(phone, 1), ...revoked(5) });
      await check(bob, row(phone, 2));
      expect(await rotate(own, 1, 2)).toBe('revoked');
      expect(await rotate(others, 11, 12, bob)).toBe('rotated');
      expect(await events()).toEqual([revokedEvent(alice)]);
      expect(await events(bob)).toEqual([]);
      await revoke(bob, phone, 6);
      await check(alice, { ...row(phone, 1), ...revoked(5) });
      await check(bob, { ...row(phone, 2), ...revoked(6) });
      expect(await rotate(others, 12, 13, bob)).toBe('revoked');
      expect(await events(bob)).toEqual([revokedEvent(bob)]);
    });

    it.each([
      ['device ID', device(phone, 1), device(phone, 2)],
      ['public key', device(phone, 1), device(laptop, 1, 102)],
    ])('lets one of two concurrent registrations of one %s win', async (_, first, second) => {
      const inputs = [first, second];
      const results = await Promise.allSettled(inputs.map((input) => register(alice, input)));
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
      await register(alice, device());
      await register(alice, device(laptop, 2));
      const [first, second, other] = [
        await family(),
        await family(phone, alice, 11),
        await family(laptop, alice, 21),
      ];
      await Promise.all([revoke(alice, phone, 5), revoke(alice, phone, 5)]);
      await revoke(alice, phone, 9);
      expect(await stored()).toEqual([{ ...row(), ...revoked(5) }, row(laptop, 2)]);
      expect(await devices.isRevoked(alice, phone)).toBe(true);
      expect(await rotate(first, 1, 2)).toBe('revoked');
      expect(await rotate(second, 11, 12)).toBe('revoked');
      expect(await rotate(other, 21, 22)).toBe('rotated');
      expect(await events()).toEqual([revokedEvent(alice)]);
      await expect(family()).rejects.toMatchObject({ kind: 'not_found' });
      for (const input of [device(phone, 3), device(uuid(3), 1)]) {
        await expect(register(alice, input)).rejects.toMatchObject({
          kind: 'already_exists',
        });
      }
      expect(await devices.list(alice)).toHaveLength(2);
    });

    it('stores nothing when the outbox append fails, and loses no event on retry', async () => {
      await register(alice, device());
      const id = await family();
      onAppend = async () => {
        expect(await stored()).toEqual([row()]);
        throw new Error('append failed');
      };
      await expect(revoke(alice, phone, 5)).rejects.toThrow('append failed');
      expect(await stored()).toEqual([row()]);
      expect(await rotate(id, 1, 2)).toBe('rotated');
      expect(await handle.storage.outbox.listPending(10)).toEqual([]);
      onAppend = async () => {};
      await revoke(alice, phone, 6);
      expect(await stored()).toEqual([{ ...row(), ...revoked(6) }]);
      expect(await rotate(id, 2, 3)).toBe('revoked');
      expect(await events()).toEqual([revokedEvent(alice)]);
    });

    it('leaves no live family when a revocation races with family calls', async () => {
      await register(alice, device());
      const id = await family();
      const [revocation, rotated, created] = await Promise.allSettled([
        revoke(alice, phone, 5),
        rotate(id, 1, 2),
        family(phone, alice, 11),
      ]);
      expect(revocation.status).toBe('fulfilled');
      expect(['rotated', 'revoked']).toContain(rotated.status === 'fulfilled' && rotated.value);
      expect(await stored()).toEqual([{ ...row(), ...revoked(5) }]);
      expect(await events()).toEqual([revokedEvent(alice)]);
      expect(await rotate(id, 2, 3)).toBe('revoked');
      if (created.status === 'fulfilled') {
        expect(await rotate(created.value, 11, 12)).toBe('revoked');
      } else expect(created.reason).toMatchObject({ kind: 'not_found' });
    });

    it('rejects unknown devices, other users and bad times without changing state', async () => {
      await register(alice, device());
      const id = await family();
      for (const call of [
        () => revoke(bob, phone, 5),
        () => revoke(alice, laptop, 5),
        () => family(laptop),
        () => family(phone, bob),
        () => devices.touch(bob, id, 5),
      ]) {
        await expect(call()).rejects.toMatchObject({ kind: 'not_found' });
      }
      await expect(revoke(alice, phone, NaN)).rejects.toBeInstanceOf(RangeError);
      await expect(devices.touch(alice, id, 1.5)).rejects.toBeInstanceOf(RangeError);
      expect(await stored()).toEqual([row()]);
      expect(await handle.storage.outbox.listPending(10)).toEqual([]);
      expect(await rotate(id, 1, 2)).toBe('rotated');
    });

    it('never rotates a family for a user who does not own it', async () => {
      await register(alice, device());
      await register(bob, device());
      const id = await family();
      for (const token of [1, 7]) {
        await expect(rotate(id, token, 2, bob)).rejects.toMatchObject(notFound);
      }
      const own = await family(phone, bob, 11);
      expect(await rotate(own, 11, 12, bob)).toBe('rotated');
      expect(await rotate(id, 1, 2)).toBe('rotated');
    });

    it('revokes the family when two calls present one token', async () => {
      await register(alice, device());
      const id = await family();
      const results = await Promise.all([rotate(id, 1, 2), rotate(id, 1, 3)]);
      expect([...results].sort()).toEqual(['reuse_detected', 'rotated']);
      for (const token of [1, 2, 3]) expect(await rotate(id, token, 4)).toBe('revoked');
    });

    it('lets one of many concurrent calls with one token rotate', async () => {
      await register(alice, device());
      const id = await family();
      const next = [2, 3, 4, 5, 6];
      const results = await Promise.all(next.map((to) => rotate(id, 1, to)));
      expect(results.filter((result) => result === 'rotated')).toHaveLength(1);
      for (const token of [1, ...next]) expect(await rotate(id, token, 7)).toBe('revoked');
    });

    it.each([0, 15, 31])('tells apart token hashes that differ only in byte %i', async (index) => {
      await register(alice, device());
      const current = bytes(1);
      const [unknown, stale] = [await family(), await family(phone, alice, 11)];
      const send = (id: string, presentedHash: Uint8Array, newHash: Uint8Array) =>
        devices.rotate(alice, id, { jkt, presentedHash, newHash, at: 1 });
      expect(await send(unknown, flipped(current, index), bytes(2))).toBe('reuse_detected');
      expect(await rotate(unknown, 1, 2)).toBe('revoked');
      const next = flipped(bytes(11), index);
      expect(await send(stale, bytes(11), next)).toBe('rotated');
      expect(await send(stale, bytes(11), bytes(2))).toBe('reuse_detected');
      expect(await send(stale, next, bytes(3))).toBe('revoked');
    });

    it('revokes only the reused family when a stale token returns', async () => {
      await register(alice, device());
      const [id, other] = [await family(), await family(phone, alice, 11)];
      expect(await rotate(id, 1, 2)).toBe('rotated');
      expect(await rotate(id, 2, 3)).toBe('rotated');
      expect(await rotate(id, 1, 4)).toBe('reuse_detected');
      expect(await rotate(id, 3, 4)).toBe('revoked');
      expect(await rotate(other, 11, 12)).toBe('rotated');
      expect(await devices.isRevoked(alice, phone)).toBe(false);
    });

    it('copies token hashes and refuses to rotate to the same one', async () => {
      await register(alice, device());
      const [first, next] = [bytes(1), bytes(2)];
      const key = jkt.slice();
      const id = await devices.createFamily(alice, { jkt: key, deviceId: phone }, first);
      first.fill(9);
      key.fill(9);
      await expect(rotate(id, 1, 1)).rejects.toBeInstanceOf(RangeError);
      const attempt = { jkt, presentedHash: bytes(1), newHash: next, at: 1 };
      expect(await devices.rotate(alice, id, attempt)).toBe('rotated');
      next.fill(9);
      expect(await rotate(id, 2, 3)).toBe('rotated');
    });

    it('records the last use of a live family only forwards', async () => {
      await register(alice, device());
      const id = await family();
      await devices.touch(alice, id, 10);
      await devices.touch(alice, id, 7);
      expect(await stored()).toEqual([{ ...row(), lastActiveAt: 10 }]);
      await revoke(alice, phone, 11);
      await devices.touch(alice, id, 12);
      expect(await stored()).toEqual([{ ...row(), lastActiveAt: 10, ...revoked(11) }]);
    });

    it('gives a deleted account no new access but still revokes', async () => {
      await register(alice, device());
      const id = await family();
      await handle.storage.users.markDeleted(alice, 4);
      await expect(register(alice, device(laptop, 2))).rejects.toMatchObject({
        kind: 'not_found',
      });
      await expect(family()).rejects.toMatchObject({ kind: 'not_found' });
      expect(await rotate(id, 1, 2)).toBe('revoked');
      await devices.touch(alice, id, 4);
      expect(await stored()).toStrictEqual([row()]);
      await revoke(alice, phone, 5);
      expect(await devices.isRevoked(alice, phone)).toBe(true);
    });

    it('touches only the device of the family, for its own user', async () => {
      for (const user of [alice, bob]) await register(user, device());
      await register(alice, device(laptop, 2));
      const id = await family();
      await devices.touch(alice, id, 10);
      await devices.touch(alice, await provisional(), 20);
      expect(await stored()).toStrictEqual([{ ...row(), lastActiveAt: 10 }, row(laptop, 2)]);
      expect(await stored(bob)).toStrictEqual([row()]);
    });

    it('refuses another jkt without changing the family', async () => {
      await register(alice, device());
      const id = await family();
      for (const key of [flipped(jkt, 0), flipped(jkt, 31)]) {
        for (const token of [1, 7]) {
          await expect(rotate(id, token, 2, alice, 1, key)).rejects.toMatchObject(notFound);
        }
      }
      expect(await rotate(id, 1, 2)).toBe('rotated');
    });

    it('ends a provisional family at its end time, a device family never', async () => {
      await register(alice, device());
      const [temporary, lasting] = [await provisional(), await family()];
      expect(await rotate(temporary, 40, 41, alice, 99)).toBe('rotated');
      expect(await rotate(temporary, 41, 42, alice, 100)).toBe('revoked');
      expect(await rotate(lasting, 1, 2, alice, 1000)).toBe('rotated');
      await expect(rotate(lasting, 2, 3, alice, -1)).rejects.toBeInstanceOf(RangeError);
      await expect(
        devices.createFamily(alice, { jkt, endsAt: NaN }, bytes(5)),
      ).rejects.toBeInstanceOf(RangeError);
    });

    it('turns a provisional family into the registered device family', async () => {
      const [id, repeat] = [await provisional(), await provisional(45)];
      expect(await register(alice, device(), 1, id)).toEqual(registered);
      expect(await register(alice, device(), 1, repeat)).toEqual(registered);
      expect(await register(alice, device(), 1, id, 1000)).toEqual(registered);
      expect(await stored()).toStrictEqual([row()]);
      await devices.touch(alice, repeat, 7);
      expect(await stored()).toStrictEqual([{ ...row(), lastActiveAt: 7 }]);
      expect(await rotate(id, 40, 41, alice, 1000)).toBe('rotated');
      await revoke(alice, phone, 5);
      expect(await rotate(id, 41, 42)).toBe('revoked');
      expect(await rotate(repeat, 45, 46)).toBe('revoked');
    });

    it('registers nothing from a family that cannot be promoted', async () => {
      await register(alice, device());
      const [out, late, open] = [await provisional(), await provisional(45), await provisional(48)];
      const taken = await family();
      await devices.revokeFamily(alice, out);
      const second = device(laptop, 2);
      for (const [from, at] of [[out], [late, 100], [taken], ['missing']] as const) {
        await expect(register(alice, second, 5, from, at)).rejects.toMatchObject(notFound);
      }
      await expect(register(alice, second, 5, open, -1)).rejects.toBeInstanceOf(RangeError);
      await expect(register(alice, device(phone, 2), 5, open)).rejects.toMatchObject({
        kind: 'already_exists',
      });
      expect(await stored()).toStrictEqual([row()]);
      expect(await rotate(open, 48, 49, alice, 100)).toBe('revoked');
    });

    it('logs out one family, or all of one user but one', async () => {
      for (const user of [alice, bob]) await register(user, device());
      const [one, two] = [await family(), await family(phone, alice, 11)];
      const three = await provisional();
      const others = await family(phone, bob, 21);
      await devices.revokeFamily(alice, one);
      await devices.revokeFamily(alice, one);
      expect(await rotate(one, 1, 2)).toBe('revoked');
      expect(await rotate(two, 11, 12)).toBe('rotated');
      await devices.revokeFamilies(alice, two);
      expect(await rotate(two, 12, 13)).toBe('rotated');
      expect(await rotate(three, 40, 41)).toBe('revoked');
      await devices.revokeFamilies(alice);
      expect(await rotate(two, 13, 14)).toBe('revoked');
      expect(await rotate(others, 21, 22, bob)).toBe('rotated');
      await expect(devices.revokeFamily(alice, 'missing')).rejects.toMatchObject(notFound);
      const stranger = userId('u_' + 'c'.repeat(25) + 'i');
      await expect(devices.revokeFamilies(stranger)).rejects.toMatchObject(notFound);
    });

    it('answers a rotation racing a logout without reviving the family', async () => {
      await register(alice, device());
      const id = await family();
      const [result] = await Promise.all([rotate(id, 1, 2), devices.revokeFamily(alice, id)]);
      expect(['rotated', 'revoked']).toContain(result);
      for (const token of [1, 2]) expect(await rotate(id, token, 3)).toBe('revoked');
    });

    it('caps active devices and lists them in the refusal', async () => {
      await register(alice, device(), 2);
      await register(alice, device(laptop, 2), 2);
      const id = await provisional();
      const refusal = await register(alice, device(uuid(3), 3), 2, id);
      expect(refusal.status).toBe('device_limit_reached');
      const listed = refusal.status === 'device_limit_reached' ? refusal.devices : [];
      expect(listed.map((item) => item.deviceId).sort()).toEqual([phone, laptop]);
      listed[0]?.certificate.fill(9);
      expect(await stored()).toStrictEqual([row(), row(laptop, 2)]);
      expect(await register(alice, device(), 1)).toEqual(registered);
      await expect(register(alice, device(phone, 3, 101), 2)).rejects.toMatchObject({
        kind: 'already_exists',
      });
      await expect(register(alice, device(phone, 1, 7), 5)).rejects.toMatchObject({
        kind: 'already_exists',
      });
      for (const cap of [0, 1.5]) {
        await expect(register(alice, device(), cap)).rejects.toBeInstanceOf(RangeError);
      }
      await revoke(alice, phone, 5);
      await devices.deactivate(alice, laptop, 6);
      expect(await register(alice, device(uuid(3), 3), 1, id)).toEqual(registered);
    });

    it('tells apart public keys that differ only in the last byte', async () => {
      await register(alice, device());
      const near = { ...device(laptop), publicKey: flipped(publicKey(1), 64) };
      expect(await register(alice, near)).toEqual(registered);
    });

    it('never exceeds the cap under concurrent registrations', async () => {
      await register(alice, device(), 2);
      const results = await Promise.all(
        [2, 3, 4, 5].map((n) => register(alice, device(uuid(n), n), 2)),
      );
      expect(results.filter(({ status }) => status === 'registered')).toHaveLength(1);
      expect(await stored()).toHaveLength(2);
    });

    it('deactivates once, keeps the certificate and can still revoke', async () => {
      await register(alice, device());
      await register(alice, device(laptop, 2));
      const [id, other] = [await family(), await family(laptop, alice, 11)];
      await Promise.all([1, 2].map(() => devices.deactivate(alice, phone, 5)));
      await devices.deactivate(alice, phone, 9);
      const gone = { ...row(), deactivatedAt: 5 };
      expect(await stored()).toStrictEqual([gone, row(laptop, 2)]);
      expect(await devices.isRevoked(alice, phone)).toBe(false);
      expect(await rotate(id, 1, 2)).toBe('revoked');
      expect(await rotate(other, 11, 12)).toBe('rotated');
      await expect(family()).rejects.toMatchObject(notFound);
      for (const input of [device(), device(phone, 3), device(uuid(3), 1)]) {
        await expect(register(alice, input)).rejects.toMatchObject({ kind: 'already_exists' });
      }
      await revoke(alice, phone, 10);
      await devices.deactivate(alice, phone, 11);
      expect(await stored()).toStrictEqual([{ ...gone, ...revoked(10) }, row(laptop, 2)]);
      expect((await events()).map((event) => event.kind).sort()).toEqual([
        'device_deactivated',
        'device_revoked',
      ]);
    });

    it('does not deactivate a revoked or unknown device', async () => {
      await register(alice, device());
      await expect(devices.deactivate(alice, laptop, 5)).rejects.toMatchObject(notFound);
      await expect(devices.deactivate(bob, phone, 5)).rejects.toMatchObject(notFound);
      await expect(devices.deactivate(alice, phone, -1)).rejects.toBeInstanceOf(RangeError);
      expect(await stored()).toStrictEqual([row()]);
      await revoke(alice, phone, 5);
      await devices.deactivate(alice, phone, 6);
      expect(await stored()).toStrictEqual([{ ...row(), ...revoked(5) }]);
      expect(await events()).toEqual([revokedEvent(alice)]);
    });

    it('stores nothing when the deactivation append fails', async () => {
      await register(alice, device());
      const id = await family();
      onAppend = () => Promise.reject(new Error('append failed'));
      await expect(devices.deactivate(alice, phone, 5)).rejects.toThrow('append failed');
      expect(await stored()).toStrictEqual([row()]);
      expect(await rotate(id, 1, 2)).toBe('rotated');
      expect(await handle.storage.outbox.listPending(10)).toEqual([]);
      onAppend = async () => {};
      await devices.deactivate(alice, phone, 6);
      expect(await events()).toMatchObject([
        { kind: 'device_deactivated', payload: { deviceId: phone } },
      ]);
    });

    it('keeps the first revocation bytes and refuses different ones', async () => {
      await register(alice, device());
      const signed = bytes(50, 64);
      await devices.revoke(alice, phone, signed, 5);
      signed.fill(9);
      (await devices.get(alice, phone))?.revocation?.fill(8);
      await revoke(alice, phone, 6);
      await expect(
        devices.revoke(alice, phone, flipped(bytes(50, 64), 63), 7),
      ).rejects.toMatchObject({ kind: 'conflict' });
      expect(await stored()).toStrictEqual([{ ...row(), ...revoked(5) }]);
      expect(await events()).toEqual([revokedEvent(alice)]);
    });

    it('lets a deactivation race a registration without exceeding the cap', async () => {
      await register(alice, device(), 1);
      const [, result] = await Promise.all([
        devices.deactivate(alice, phone, 5),
        register(alice, device(laptop, 2), 1),
      ]);
      const added = result.status === 'registered' ? [row(laptop, 2)] : [];
      expect(await stored()).toStrictEqual([{ ...row(), deactivatedAt: 5 }, ...added]);
    });

    it('leaves no live device family when a deactivation races a repeat', async () => {
      await register(alice, device());
      const id = await provisional();
      const [, repeat] = await Promise.allSettled([
        devices.deactivate(alice, phone, 5),
        register(alice, device(), 5, id),
      ]);
      // A refused repeat leaves the session provisional; an accepted one was the device's by then.
      expect(await rotate(id, 40, 41)).toBe(repeat.status === 'fulfilled' ? 'revoked' : 'rotated');
    });
  });
}
