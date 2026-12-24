import { jwkThumbprint, MemoryKeyStore, publicKeyFromJwk } from '@moneta/crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deviceId, type UserId, userId } from '../../../src/storage/keys.js';
import type {
  Device,
  Devices,
  NewDevice,
  RegisterResult,
} from '../../../src/storage/ports/devices.js';
import type { StorageHandle } from '../../../src/storage/storage.js';
import { account, alice, bob, bytes, plain } from './users.js';

const uuid = (n: number) => deviceId(`00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
const phone = uuid(1);
const laptop = uuid(2);
const keys = await Promise.all(
  Array.from({ length: 8 }, async () => {
    const jwk = await new MemoryKeyStore().generateSigningKey();
    return { publicKey: publicKeyFromJwk(jwk), jkt: jwkThumbprint(jwk) };
  }),
);
const keyPair = (n: number) => {
  const { publicKey, jkt } = keys[n] as (typeof keys)[number];
  return { publicKey: publicKey.slice(), jkt: jkt.slice() };
};
const jkt = (n: number) => keyPair(n).jkt;
const device = (id = phone, key = 1, cert = key + 100): NewDevice => ({
  deviceId: id,
  ...keyPair(key),
  certificate: bytes(cert, 200),
});
const flipped = (token: Uint8Array, index: number) =>
  token.map((byte, i) => (i === index ? byte ^ 1 : byte));
const revokedEvent = (user: UserId) => ({
  kind: 'device_revoked',
  payload: { deviceId: phone },
  id: { kind: 'user', key: user, localId: expect.any(String) as string },
});

const plainRows = (rows: Device[]) =>
  rows
    .map((row) => ({
      ...row,
      publicKey: plain(row.publicKey),
      certificate: plain(row.certificate),
      jkt: plain(row.jkt),
      ...(row.revocation && { revocation: plain(row.revocation) }),
    }))
    .sort((a, b) => a.deviceId.localeCompare(b.deviceId));
// Starts the calls in the given or the reverse order; results keep the given order.
function settle<T>(calls: (() => Promise<T>)[], reversed: boolean) {
  const started = (reversed ? [...calls].reverse() : calls).map((call) => call());
  return Promise.allSettled(reversed ? started.reverse() : started);
}
const valueOf = (result: PromiseSettledResult<unknown> | undefined) =>
  result?.status === 'fulfilled' ? result.value : undefined;
const plainResult = (value: unknown) => {
  const result = value as RegisterResult;
  return result.status === 'registered'
    ? result
    : { ...result, devices: plainRows(result.devices) };
};
const orders = [false, true];
const withdrawals = ['revoke', 'deactivate'] as const;
const races = withdrawals.flatMap((kind) => orders.map((reversed) => [kind, reversed] as const));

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
    const stored = async (user = alice) => plainRows(await devices.list(user));
    const row = (id = phone, key = 1, cert = key + 100) => ({
      deviceId: id,
      publicKey: plain(keyPair(key).publicKey),
      certificate: plain(bytes(cert, 200)),
      jkt: plain(jkt(key)),
    });
    const revoked = (at: number) => ({ revokedAt: at, revocation: plain(bytes(50, 64)) });
    const revoke = (user: UserId, id: typeof phone, at: number) =>
      devices.revoke(user, id, bytes(50, 64), at);
    const register = (user: UserId, input: NewDevice, cap = 5, from?: string, at = 1) =>
      devices.register(user, input, cap, from === undefined ? undefined : { familyId: from, at });
    const family = (key = 1, token = 1, user = alice, id = uuid(key)) =>
      devices.createFamily(user, { jkt: jkt(key), deviceId: id }, bytes(token));
    const provisional = (token = 40, key = 1, user = alice) =>
      devices.createFamily(user, { jkt: jkt(key), endsAt: 100 }, bytes(token));
    const rotate = (familyId: string, from: number, to: number, key = 1, user = alice, at = 1) =>
      devices.rotate(user, familyId, {
        jkt: jkt(key),
        presentedHash: bytes(from),
        newHash: bytes(to),
        at,
      });
    const withdraw = (kind: (typeof withdrawals)[number]) =>
      kind === 'revoke' ? revoke(alice, phone, 5) : devices.deactivate(alice, phone, 5);
    const registered = { status: 'registered' };
    const notFound = { kind: 'not_found' };

    it('registers devices per user and returns copies', async () => {
      const input = device();
      await register(alice, input);
      input.publicKey.fill(9);
      input.certificate.fill(9);
      input.jkt.fill(9);
      await register(alice, device(laptop, 2));
      (await devices.get(alice, phone))?.publicKey.fill(8);
      (await devices.list(alice))[0]?.certificate.fill(8);
      (await devices.get(alice, phone))?.jkt.fill(8);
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
      const [own, others] = [await family(), await family(2, 11, bob, phone)];
      const check = async (
        user: UserId,
        expected: ReturnType<typeof row> & Partial<ReturnType<typeof revoked>>,
      ) => {
        const found = await devices.get(user, phone);
        expect(found && plainRows([found])).toStrictEqual([expected]);
        expect(await stored(user)).toStrictEqual([expected]);
        expect(await devices.isRevoked(user, phone)).toBe('revokedAt' in expected);
      };
      await check(alice, row(phone, 1));
      await check(bob, row(phone, 2));
      await revoke(alice, phone, 5);
      await check(alice, { ...row(phone, 1), ...revoked(5) });
      await check(bob, row(phone, 2));
      expect(await rotate(own, 1, 2)).toBe('revoked');
      expect(await rotate(others, 11, 12, 2, bob)).toBe('rotated');
      expect(await events()).toEqual([revokedEvent(alice)]);
      expect(await events(bob)).toEqual([]);
      await revoke(bob, phone, 6);
      await check(alice, { ...row(phone, 1), ...revoked(5) });
      await check(bob, { ...row(phone, 2), ...revoked(6) });
      expect(await rotate(others, 12, 13, 2, bob)).toBe('revoked');
      expect(await events(bob)).toEqual([revokedEvent(bob)]);
    });

    it.each([
      ['device ID', device(phone, 1), device(phone, 2)],
      ['public key', device(phone, 1), { ...device(laptop, 1, 102), jkt: jkt(2) }],
      ['key thumbprint', device(phone, 1), { ...device(laptop, 2), jkt: jkt(1) }],
    ])('lets one of two concurrent registrations of one %s win', async (_, first, second) => {
      const inputs = [first, second];
      const results = await Promise.allSettled(inputs.map((input) => register(alice, input)));
      expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
      expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
        reason: { kind: 'already_exists' },
      });
      const winner = inputs[results.findIndex(({ status }) => status === 'fulfilled')];
      expect(await stored()).toStrictEqual(winner && plainRows([winner]));
    });

    it('revokes a device with its families and one outbox entry, however often', async () => {
      await register(alice, device());
      await register(alice, device(laptop, 2));
      const [first, second, other] = [await family(), await family(1, 11), await family(2, 21)];
      await Promise.all([revoke(alice, phone, 5), revoke(alice, phone, 5)]);
      await revoke(alice, phone, 9);
      expect(await stored()).toEqual([{ ...row(), ...revoked(5) }, row(laptop, 2)]);
      expect(await devices.isRevoked(alice, phone)).toBe(true);
      expect(await rotate(first, 1, 2)).toBe('revoked');
      expect(await rotate(second, 11, 12)).toBe('revoked');
      expect(await rotate(other, 21, 22, 2)).toBe('rotated');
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
      const [id, waiting] = [await family(), await provisional()];
      onAppend = async () => {
        expect(await stored()).toEqual([row()]);
        throw new Error('append failed');
      };
      await expect(revoke(alice, phone, 5)).rejects.toThrow('append failed');
      expect(await stored()).toEqual([row()]);
      expect(await rotate(id, 1, 2)).toBe('rotated');
      expect(await rotate(waiting, 40, 41)).toBe('rotated');
      expect(await handle.storage.outbox.listPending(10)).toEqual([]);
      onAppend = async () => {};
      await revoke(alice, phone, 6);
      expect(await stored()).toEqual([{ ...row(), ...revoked(6) }]);
      expect(await rotate(id, 2, 3)).toBe('revoked');
      expect(await events()).toEqual([revokedEvent(alice)]);
    });

    it.each(races)(
      'leaves no live family of the key when %s races with family calls (reversed: %s)',
      async (kind, reversed) => {
        await register(alice, device());
        const id = await family();
        const [temporary, promoting] = [await provisional(45), await provisional(48)];
        const [withdrawal, rotated, early, created, opened, repeat] = await settle<unknown>(
          [
            () => withdraw(kind),
            () => rotate(id, 1, 2),
            () => rotate(temporary, 45, 46),
            () => family(1, 11),
            () => provisional(50),
            () => register(alice, device(), 5, promoting),
          ],
          reversed,
        );
        expect(withdrawal?.status).toBe('fulfilled');
        for (const result of [rotated, early]) {
          expect(['rotated', 'revoked']).toContain(valueOf(result));
        }
        const made = [
          [created, 11],
          [opened, 50],
        ] as const;
        for (const [result, token] of made) {
          if (result?.status === 'fulfilled') {
            expect(await rotate(result.value as string, token, 3)).toBe('revoked');
          } else expect(result?.reason).toMatchObject(notFound);
        }
        if (repeat?.status === 'fulfilled') expect(repeat.value).toEqual(registered);
        else expect(repeat?.reason).toMatchObject(notFound);
        expect(await rotate(id, 2, 3)).toBe('revoked');
        expect(await rotate(temporary, 46, 47)).toBe('revoked');
        expect(await rotate(promoting, 48, 49)).toBe('revoked');
        const at = kind === 'revoke' ? revoked(5) : { deactivatedAt: 5 };
        expect(await stored()).toStrictEqual([{ ...row(), ...at }]);
        expect(await events()).toMatchObject([{ kind: `device_${kind}d` }]);
      },
    );

    it.each(withdrawals)('ends every family of the key on %s, and no other', async (kind) => {
      await register(alice, device(laptop, 2));
      const [promoted, waiting] = [await provisional(40), await provisional(45)];
      await register(alice, device(), 5, promoted);
      const ended = [
        [promoted, 40],
        [waiting, 45],
        [await provisional(48), 48],
        [await family(), 1],
        [await family(1, 11), 11],
      ] as const;
      const unrelated = [
        [await family(2, 21), 21, 2],
        [await provisional(50, 2), 50, 2],
        [await provisional(52, 3), 52, 3],
      ] as const;
      await withdraw(kind);
      for (const [id, token] of ended) expect(await rotate(id, token, 60)).toBe('revoked');
      await expect(provisional(55)).rejects.toMatchObject(notFound);
      await expect(register(alice, device(), 5, waiting)).rejects.toMatchObject(notFound);
      for (const [id, token, key] of unrelated) {
        expect(await rotate(id, token, 61, key)).toBe('rotated');
      }
      await provisional(57, 2);
    });

    it('binds a family to the key of its device', async () => {
      await register(alice, device());
      const other = await provisional(40, 3);
      for (const cap of [5, 1]) {
        for (const input of [device(), device(laptop, 2)]) {
          await expect(register(alice, input, cap, other)).rejects.toMatchObject(notFound);
          await devices.touch(alice, other, 9);
        }
      }
      for (const key of [2, 3]) {
        await expect(family(key, 1, alice, phone)).rejects.toMatchObject(notFound);
      }
      expect(await stored()).toStrictEqual([row()]);
      expect(await rotate(other, 40, 41, 3, alice, 99)).toBe('rotated');
      expect(await rotate(other, 41, 42, 3, alice, 100)).toBe('revoked');
    });

    it('rejects unknown devices, other users and bad times without changing state', async () => {
      await register(alice, device());
      const id = await family();
      for (const call of [
        () => revoke(bob, phone, 5),
        () => revoke(alice, laptop, 5),
        () => family(2),
        () => family(1, 1, bob),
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
        await expect(rotate(id, token, 2, 1, bob)).rejects.toMatchObject(notFound);
      }
      const own = await family(1, 11, bob);
      expect(await rotate(own, 11, 12, 1, bob)).toBe('rotated');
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
      const [unknown, stale] = [await family(), await family(1, 11)];
      const send = (id: string, presentedHash: Uint8Array, newHash: Uint8Array) =>
        devices.rotate(alice, id, { jkt: jkt(1), presentedHash, newHash, at: 1 });
      expect(await send(unknown, flipped(current, index), bytes(2))).toBe('reuse_detected');
      expect(await rotate(unknown, 1, 2)).toBe('revoked');
      const next = flipped(bytes(11), index);
      expect(await send(stale, bytes(11), next)).toBe('rotated');
      expect(await send(stale, bytes(11), bytes(2))).toBe('reuse_detected');
      expect(await send(stale, next, bytes(3))).toBe('revoked');
    });

    it('revokes only the reused family when a stale token returns', async () => {
      await register(alice, device());
      const [id, other] = [await family(), await family(1, 11)];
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
      const key = jkt(1);
      const id = await devices.createFamily(alice, { jkt: key, deviceId: phone }, first);
      first.fill(9);
      key.fill(9);
      await expect(rotate(id, 1, 1)).rejects.toBeInstanceOf(RangeError);
      const attempt = { jkt: jkt(1), presentedHash: bytes(1), newHash: next, at: 1 };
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
      await expect(provisional()).rejects.toMatchObject(notFound);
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

    it('refuses another jkt before and after promotion', async () => {
      await register(alice, device());
      const [certified, temporary] = [await family(), await provisional(40, 3)];
      const refuse = async (id: string, own: number, token: number) => {
        for (const key of [flipped(jkt(own), 0), flipped(jkt(own), 31), jkt(2)]) {
          for (const presented of [token, 7]) {
            const attempt = { jkt: key, presentedHash: bytes(presented), newHash: bytes(2), at: 1 };
            await expect(devices.rotate(alice, id, attempt)).rejects.toMatchObject(notFound);
          }
        }
        expect(await rotate(id, token, token + 1, own)).toBe('rotated');
      };
      await refuse(certified, 1, 1);
      await refuse(temporary, 3, 40);
      await register(alice, device(uuid(3), 3), 5, temporary);
      await refuse(temporary, 3, 41);
    });

    it('ends a provisional family at its end time, a device family never', async () => {
      await register(alice, device());
      const [temporary, lasting] = [await provisional(), await family()];
      expect(await rotate(temporary, 40, 41, 1, alice, 99)).toBe('rotated');
      expect(await rotate(temporary, 41, 42, 1, alice, 100)).toBe('revoked');
      expect(await rotate(lasting, 1, 2, 1, alice, 1000)).toBe('rotated');
      await expect(rotate(lasting, 2, 3, 1, alice, -1)).rejects.toBeInstanceOf(RangeError);
      await expect(
        devices.createFamily(alice, { jkt: jkt(1), endsAt: NaN }, bytes(5)),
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
      expect(await rotate(id, 40, 41, 1, alice, 1000)).toBe('rotated');
      expect(await rotate(repeat, 45, 46, 1, alice, 1000)).toBe('rotated');
      await revoke(alice, phone, 5);
      expect(await rotate(id, 41, 42)).toBe('revoked');
      expect(await rotate(repeat, 46, 47)).toBe('revoked');
    });

    it('registers nothing from a family that cannot be promoted', async () => {
      await register(alice, device());
      const out = await provisional(40, 2);
      const [late, open] = [await provisional(45, 2), await provisional(48, 2)];
      const taken = await family();
      await devices.revokeFamily(alice, out);
      const second = device(laptop, 2);
      for (const [from, at] of [[out], [late, 100], [taken], ['missing']] as const) {
        await expect(register(alice, second, 5, from, at)).rejects.toMatchObject(notFound);
      }
      const shared = { ...second, jkt: jkt(1) };
      await expect(register(alice, shared, 5, taken)).rejects.toMatchObject(notFound);
      await expect(register(alice, second, 5, open, -1)).rejects.toBeInstanceOf(RangeError);
      await expect(register(alice, device(phone, 2), 5, open)).rejects.toMatchObject({
        kind: 'already_exists',
      });
      expect(await stored()).toStrictEqual([row()]);
      expect(await rotate(open, 48, 49, 2, alice, 100)).toBe('revoked');
    });

    it('logs out one family', async () => {
      await register(alice, device());
      const [one, two] = [await family(), await family(1, 11)];
      await devices.revokeFamily(alice, one);
      await devices.revokeFamily(alice, one);
      expect(await rotate(one, 1, 2)).toBe('revoked');
      expect(await rotate(two, 11, 12)).toBe('rotated');
      await expect(devices.revokeFamily(alice, 'missing')).rejects.toMatchObject(notFound);
      const stranger = userId('u_' + 'c'.repeat(25) + 'i');
      await expect(devices.revokeFamilies(stranger)).rejects.toMatchObject(notFound);
    });

    it.each([
      ['a certified one', 0],
      ['a provisional one', 3],
      ['none', -1],
    ])('ends every family of one user but %s', async (_, kept) => {
      for (const user of [alice, bob]) await register(user, device());
      await register(alice, device(laptop, 2));
      const families = [
        { id: await family(), token: 1, key: 1 },
        { id: await family(2, 11), token: 11, key: 2 },
        { id: await provisional(40), token: 40, key: 1 },
        { id: await provisional(45, 3), token: 45, key: 3 },
      ];
      const [own, temporary] = [await family(1, 21, bob), await provisional(48, 3, bob)];
      await devices.revokeFamilies(alice, families[kept]?.id);
      for (const [index, { id, token, key }] of families.entries()) {
        expect(await rotate(id, token, 60, key)).toBe(index === kept ? 'rotated' : 'revoked');
      }
      expect(await rotate(own, 21, 22, 1, bob)).toBe('rotated');
      expect(await rotate(temporary, 48, 49, 3, bob)).toBe('rotated');
    });

    it.each(orders)(
      'answers a rotation racing a logout without reviving the family (reversed: %s)',
      async (reversed) => {
        await register(alice, device());
        const id = await family();
        const [result, logout] = await settle<unknown>(
          [() => rotate(id, 1, 2), () => devices.revokeFamily(alice, id)],
          reversed,
        );
        expect(logout?.status).toBe('fulfilled');
        expect(['rotated', 'revoked']).toContain(valueOf(result));
        for (const token of [1, 2]) expect(await rotate(id, token, 3)).toBe('revoked');
      },
    );

    it('refuses at the cap with the active devices and changes nothing', async () => {
      for (const n of [1, 2, 3, 4]) await register(alice, device(uuid(n), n));
      const busy = await family(3, 31);
      await devices.touch(alice, busy, 8);
      await revoke(alice, phone, 5);
      await devices.deactivate(alice, laptop, 6);
      const before = await stored();
      const active = before.filter(({ deviceId }) => deviceId !== phone && deviceId !== laptop);
      const fifth = device(uuid(5), 5);
      const [id, out] = [await provisional(40, 5), await provisional(45, 5)];
      const spare = await provisional(47, 5);
      expect(await register(alice, fifth, 2, spare)).toMatchObject({
        status: 'device_limit_reached',
      });
      expect(await rotate(spare, 47, 48, 5, alice, 99)).toBe('rotated');
      expect(await rotate(spare, 48, 49, 5, alice, 100)).toBe('revoked');
      const refusal = await register(alice, fifth, 2, id);
      const listed = refusal.status === 'device_limit_reached' ? refusal.devices : [];
      expect(plainRows(listed)).toStrictEqual(active);
      listed[0]?.certificate.fill(9);
      await devices.touch(alice, id, 9);
      await devices.revokeFamily(alice, out);
      const late = await provisional(50, 6);
      for (const [from, at] of [[out], [spare, 100], ['missing'], [late]] as const) {
        await expect(register(alice, fifth, 2, from, at)).rejects.toMatchObject(notFound);
      }
      expect(await stored()).toStrictEqual(before);
      expect(await register(alice, device(uuid(3), 3), 1)).toEqual(registered);
      await expect(register(alice, device(uuid(3), 5, 103), 2)).rejects.toMatchObject({
        kind: 'already_exists',
      });
      for (const input of [device(uuid(3), 3, 7), { ...device(uuid(3), 3), jkt: jkt(7) }]) {
        await expect(register(alice, input)).rejects.toMatchObject({ kind: 'already_exists' });
      }
      for (const cap of [0, 1.5]) {
        await expect(register(alice, fifth, cap)).rejects.toBeInstanceOf(RangeError);
      }
      expect(await rotate(id, 40, 41, 5)).toBe('rotated');
      expect(await register(alice, device(uuid(6), 5), 3, id)).toEqual(registered);
    });

    it('tells apart keys that differ only in the last byte', async () => {
      await register(alice, device());
      const { publicKey, jkt: own } = keyPair(1);
      const near = { ...device(laptop), publicKey: flipped(publicKey, 64), jkt: flipped(own, 31) };
      expect(await register(alice, near)).toEqual(registered);
    });

    it.each(orders)(
      'gives the last slot to one of many registrations (reversed: %s)',
      async (reversed) => {
        await register(alice, device(), 2);
        const sessions = [];
        for (const n of [2, 3, 4, 5]) sessions.push({ n, id: await provisional(n, n) });
        const calls = sessions.map(
          ({ n, id }) =>
            () =>
              register(alice, device(uuid(n), n), 2, id),
        );
        const results = await settle(calls, reversed);
        const outcomes = results.map((result) => plainResult(valueOf(result)));
        const winners = sessions.filter((_, i) => outcomes[i]?.status === 'registered');
        expect(winners).toHaveLength(1);
        const rows = [row(), ...winners.map(({ n }) => row(uuid(n), n))];
        expect(await stored()).toStrictEqual(rows);
        const full = { status: 'device_limit_reached', devices: rows };
        for (const [i, { n, id }] of sessions.entries()) {
          const won = outcomes[i]?.status === 'registered';
          expect(outcomes[i]).toStrictEqual(won ? registered : full);
          expect(await rotate(id, n, 60, n, alice, 100)).toBe(won ? 'rotated' : 'revoked');
        }
      },
    );

    it('deactivates once, keeps the certificate and can still revoke', async () => {
      await register(alice, device());
      await register(alice, device(laptop, 2));
      const [id, other] = [await family(), await family(2, 11)];
      await Promise.all([1, 2].map(() => devices.deactivate(alice, phone, 5)));
      await devices.deactivate(alice, phone, 9);
      const gone = { ...row(), deactivatedAt: 5 };
      expect(await stored()).toStrictEqual([gone, row(laptop, 2)]);
      expect(await devices.isRevoked(alice, phone)).toBe(false);
      expect(await rotate(id, 1, 2)).toBe('revoked');
      expect(await rotate(other, 11, 12, 2)).toBe('rotated');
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
      const [id, waiting] = [await family(), await provisional()];
      onAppend = () => Promise.reject(new Error('append failed'));
      await expect(devices.deactivate(alice, phone, 5)).rejects.toThrow('append failed');
      expect(await stored()).toStrictEqual([row()]);
      expect(await rotate(id, 1, 2)).toBe('rotated');
      expect(await rotate(waiting, 40, 41)).toBe('rotated');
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

    it.each(orders)(
      'lets a deactivation race a registration within the cap (reversed: %s)',
      async (reversed) => {
        await register(alice, device(), 1);
        const id = await provisional(42, 2);
        const [freed, result] = await settle<unknown>(
          [
            () => devices.deactivate(alice, phone, 5),
            () => register(alice, device(laptop, 2), 1, id),
          ],
          reversed,
        );
        expect(freed?.status).toBe('fulfilled');
        const gone = { ...row(), deactivatedAt: 5 };
        const outcome = plainResult(valueOf(result));
        const refused = outcome.status === 'device_limit_reached';
        expect(outcome).toStrictEqual(
          refused ? { status: 'device_limit_reached', devices: [row()] } : registered,
        );
        expect(await stored()).toStrictEqual(refused ? [gone] : [gone, row(laptop, 2)]);
        if (refused) expect(await rotate(id, 42, 43, 2, alice, 99)).toBe('rotated');
        const later = await rotate(id, refused ? 43 : 42, 44, 2, alice, 100);
        expect(later).toBe(refused ? 'revoked' : 'rotated');
      },
    );
  });
}
