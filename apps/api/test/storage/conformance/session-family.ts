import { beforeEach, describe, expect, it } from 'vitest';
import type { Devices } from '../../../src/storage/ports/devices.js';
import type { Users } from '../../../src/storage/ports/users.js';
import { deviceId, userId } from '../../../src/storage/keys.js';
import { ConflictError, NotFoundError } from '../../../src/storage/errors.js';
import { account, bytes } from './users.js';

const alice = userId('u_' + 'a'.repeat(26));
const bob = userId('u_' + 'b'.repeat(25) + 'e');
const phone = deviceId('00000000-0000-7000-8000-000000000001');
const device = (key: Uint8Array) => ({
  deviceId: phone,
  publicKey: bytes(11, 65),
  certificate: bytes(12, 200),
  jkt: key,
});

type Fixture = { devices: Devices; users: Users; reset(): Promise<void> };

export function sessionFamilySuite(factory: () => Fixture | Promise<Fixture>): void {
  describe('session family lifetime contract', () => {
    let fixture: Fixture;
    beforeEach(async () => {
      fixture = await factory();
      await fixture.reset();
    });
    const createUser = async (id = alice) => fixture.users.create(account(id));
    const provisional = (key = bytes(2)) =>
      fixture.devices.createFamily(
        alice,
        {
          jkt: key,
          endsAt: 20_000,
          lifetime: { issuedAt: 10_000, idleLifetimeMs: 5_000, absoluteEndsAt: 20_000 },
        },
        bytes(3),
      );

    it('reads a user scoped family without exposing its token hash and enforces exact expiry', async () => {
      await createUser();
      const id = await provisional();
      expect(await fixture.devices.getFamily(bob, id, 10_001)).toBeUndefined();
      const family = await fixture.devices.getFamily(alice, id, 14_999);
      expect(family).toMatchObject({
        issuedAt: 10_000,
        lastActivityAt: 10_000,
        absoluteEndsAt: 20_000,
        idleEndsAt: 15_000,
        live: true,
      });
      expect(family && 'tokenHash' in family).toBe(false);
      expect((await fixture.devices.getFamily(alice, id, 9_999))?.live).toBe(false);
      expect((await fixture.devices.getFamily(alice, id, 15_000))?.live).toBe(false);
      await expect(fixture.devices.getFamily(alice, id, -1)).rejects.toThrow(RangeError);
      const absoluteOnly = await fixture.devices.createFamily(
        alice,
        { jkt: bytes(22), endsAt: 20_000 },
        bytes(23),
      );
      expect((await fixture.devices.getFamily(alice, absoluteOnly, 20_000))?.live).toBe(false);
    });

    it('promotes without extending the absolute deadline and reports device certification state', async () => {
      await createUser();
      const key = bytes(2);
      const id = await provisional(key);
      expect(
        await fixture.devices.register(alice, device(key), 5, { familyId: id, at: 11_000 }),
      ).toEqual({ status: 'registered' });
      const promoted = await fixture.devices.getFamily(alice, id, 11_000);
      expect(promoted).toMatchObject({
        deviceId: phone,
        absoluteEndsAt: 20_000,
        lastActivityAt: 11_000,
        idleEndsAt: 16_000,
        live: true,
      });
      // Postgres returns a Buffer: compare the bytes, not the view type.
      expect(Buffer.from(promoted?.device?.certificate ?? [])).toEqual(Buffer.from(bytes(12, 200)));
      expect(promoted?.provisionalEndsAt).toBeUndefined();
      expect((await fixture.devices.getFamily(alice, id, 20_000))?.live).toBe(false);
    });

    it('keeps provisional and certified absolute deadlines independent', async () => {
      await createUser();
      const shortProvisionalKey = bytes(27);
      const shortProvisional = await fixture.devices.createFamily(
        alice,
        {
          jkt: shortProvisionalKey,
          endsAt: 11_000,
          lifetime: { issuedAt: 10_000, absoluteEndsAt: 20_000 },
        },
        bytes(28),
      );
      const provisionalView = await fixture.devices.getFamily(alice, shortProvisional, 10_999);
      expect(provisionalView).toMatchObject({
        provisionalEndsAt: 11_000,
        absoluteEndsAt: 20_000,
        live: true,
      });
      expect((await fixture.devices.getFamily(alice, shortProvisional, 11_000))?.live).toBe(false);
      await expect(
        fixture.devices.register(alice, device(shortProvisionalKey), 5, {
          familyId: shortProvisional,
          at: 11_000,
        }),
      ).rejects.toThrow();

      const longProvisionalKey = bytes(29);
      const longProvisional = await fixture.devices.createFamily(
        alice,
        {
          jkt: longProvisionalKey,
          endsAt: 30_000,
          lifetime: { issuedAt: 10_000, absoluteEndsAt: 12_000 },
        },
        bytes(30),
      );
      await fixture.devices.register(alice, device(longProvisionalKey), 5, {
        familyId: longProvisional,
        at: 11_000,
      });
      expect((await fixture.devices.getFamily(alice, longProvisional, 11_999))?.live).toBe(true);
      expect((await fixture.devices.getFamily(alice, longProvisional, 12_000))?.live).toBe(false);

      const expiresAtPromotionKey = bytes(41);
      const expiresAtPromotion = await fixture.devices.createFamily(
        alice,
        {
          jkt: expiresAtPromotionKey,
          endsAt: 30_000,
          lifetime: { issuedAt: 10_000, absoluteEndsAt: 12_000 },
        },
        bytes(42),
      );
      const expiresAtPromotionDevice = {
        ...device(expiresAtPromotionKey),
        deviceId: deviceId('00000000-0000-7000-8000-000000000042'),
        publicKey: bytes(47, 65),
      };
      await expect(
        fixture.devices.register(alice, expiresAtPromotionDevice, 5, {
          familyId: expiresAtPromotion,
          at: 12_000,
        }),
      ).rejects.toThrow();
    });

    it('does not move activity or idle expiry backwards for out-of-order successful operations', async () => {
      await createUser();
      const key = bytes(36);
      const idDevice = deviceId('00000000-0000-7000-8000-000000000036');
      await fixture.devices.register(
        alice,
        { ...device(key), deviceId: idDevice, publicKey: bytes(37, 65) },
        5,
      );
      const id = await fixture.devices.createFamily(
        alice,
        { jkt: key, deviceId: idDevice, lifetime: { issuedAt: 100, idleLifetimeMs: 1_000 } },
        bytes(38),
      );
      await fixture.devices.rotate(alice, id, {
        jkt: key,
        presentedHash: bytes(38),
        newHash: bytes(39),
        at: 700,
      });
      await fixture.devices.rotate(alice, id, {
        jkt: key,
        presentedHash: bytes(39),
        newHash: bytes(40),
        at: 600,
      });
      expect(await fixture.devices.getFamily(alice, id, 701)).toMatchObject({
        lastActivityAt: 700,
        idleEndsAt: 1_700,
      });
    });

    it('keeps legacy callers provisional until promotion without retaining their deadline', async () => {
      await createUser();
      const key = bytes(48);
      const id = await fixture.devices.createFamily(alice, { jkt: key, endsAt: 11_000 }, bytes(49));
      const legacyDevice = {
        ...device(key),
        deviceId: deviceId('00000000-0000-7000-8000-000000000048'),
        publicKey: bytes(50, 65),
      };
      await fixture.devices.register(alice, legacyDevice, 5, { familyId: id, at: 10_500 });
      expect(await fixture.devices.getFamily(alice, id, 20_000)).toMatchObject({
        deviceId: legacyDevice.deviceId,
        live: true,
      });
      expect((await fixture.devices.getFamily(alice, id, 20_000))?.absoluteEndsAt).toBeUndefined();
    });

    it('refuses promotion exactly at the idle deadline while other deadlines remain', async () => {
      await createUser();
      const key = bytes(2);
      const id = await provisional(key);
      await expect(
        fixture.devices.register(alice, device(key), 5, { familyId: id, at: 15_000 }),
      ).rejects.toThrow(NotFoundError);
    });

    it('refuses stale credential versions and keeps deletion and revocation authoritative', async () => {
      await createUser();
      await expect(
        fixture.devices.createFamily(
          alice,
          {
            jkt: bytes(4),
            deviceId: phone,
            credentialVersion: 2,
          },
          bytes(5),
        ),
      ).rejects.toBeInstanceOf(ConflictError);
      const id = await provisional();
      await fixture.devices.revokeFamily(alice, id);
      expect((await fixture.devices.getFamily(alice, id, 10_001))?.live).toBe(false);
      const deleted = await provisional(bytes(6));
      await fixture.users.markDeleted(alice, 12_000);
      expect((await fixture.devices.getFamily(alice, deleted, 12_001))?.live).toBe(false);
    });

    it('refuses deactivated devices and serializes competing rotations', async () => {
      await createUser();
      const key = bytes(7);
      await fixture.devices.register(alice, device(key), 5);
      const certified = await fixture.devices.createFamily(
        alice,
        {
          jkt: key,
          deviceId: phone,
          lifetime: { issuedAt: 1_000, absoluteEndsAt: 9_000, idleLifetimeMs: 2_000 },
        },
        bytes(8),
      );
      await fixture.devices.deactivate(alice, phone, 1_200);
      expect((await fixture.devices.getFamily(alice, certified, 1_201))?.live).toBe(false);

      const otherKey = bytes(9);
      const otherDevice = {
        ...device(otherKey),
        deviceId: deviceId('00000000-0000-7000-8000-000000000002'),
        publicKey: bytes(21, 65),
      };
      await fixture.devices.register(alice, otherDevice, 5);
      const id = await fixture.devices.createFamily(
        alice,
        {
          jkt: otherKey,
          deviceId: otherDevice.deviceId,
          lifetime: { issuedAt: 2_000, absoluteEndsAt: 9_000 },
        },
        bytes(10),
      );
      const outcomes = await Promise.all([
        fixture.devices.rotate(alice, id, {
          jkt: otherKey,
          presentedHash: bytes(10),
          newHash: bytes(11),
          at: 2_100,
        }),
        fixture.devices.rotate(alice, id, {
          jkt: otherKey,
          presentedHash: bytes(10),
          newHash: bytes(12),
          at: 2_101,
        }),
      ]);
      expect(outcomes.sort()).toEqual(['reuse_detected', 'rotated']);
      expect((await fixture.devices.getFamily(alice, id, 2_102))?.revoked).toBe(true);
    });

    it('refreshes only the idle deadline and refuses rotation at absolute expiry', async () => {
      await createUser();
      const key = bytes(13);
      const thirdDevice = {
        ...device(key),
        deviceId: deviceId('00000000-0000-7000-8000-000000000003'),
        publicKey: bytes(22, 65),
      };
      await fixture.devices.register(alice, thirdDevice, 5);
      const id = await fixture.devices.createFamily(
        alice,
        {
          jkt: key,
          deviceId: thirdDevice.deviceId,
          lifetime: { issuedAt: 100, absoluteEndsAt: 10_000, idleLifetimeMs: 1_000 },
        },
        bytes(14),
      );
      expect(
        await fixture.devices.rotate(alice, id, {
          jkt: key,
          presentedHash: bytes(14),
          newHash: bytes(15),
          at: 500,
        }),
      ).toBe('rotated');
      expect(await fixture.devices.getFamily(alice, id, 501)).toMatchObject({
        absoluteEndsAt: 10_000,
        idleEndsAt: 1_500,
        lastActivityAt: 500,
      });
      expect(
        await fixture.devices.rotate(alice, id, {
          jkt: key,
          presentedHash: bytes(15),
          newHash: bytes(16),
          at: 10_000,
        }),
      ).toBe('revoked');
    });

    it('refuses rotation exactly at the idle deadline', async () => {
      await createUser();
      const key = bytes(17);
      const idDevice = deviceId('00000000-0000-7000-8000-000000000017');
      await fixture.devices.register(
        alice,
        { ...device(key), deviceId: idDevice, publicKey: bytes(18, 65) },
        5,
      );
      const id = await fixture.devices.createFamily(
        alice,
        { jkt: key, deviceId: idDevice, lifetime: { issuedAt: 100, idleLifetimeMs: 1_000 } },
        bytes(19),
      );
      expect(
        await fixture.devices.rotate(alice, id, {
          jkt: key,
          presentedHash: bytes(19),
          newHash: bytes(20),
          at: 1_100,
        }),
      ).toBe('revoked');
    });

    it('refuses rotation exactly at the absolute deadline while idle time remains', async () => {
      await createUser();
      const key = bytes(43);
      const idDevice = deviceId('00000000-0000-7000-8000-000000000043');
      await fixture.devices.register(
        alice,
        { ...device(key), deviceId: idDevice, publicKey: bytes(44, 65) },
        5,
      );
      const id = await fixture.devices.createFamily(
        alice,
        {
          jkt: key,
          deviceId: idDevice,
          lifetime: { issuedAt: 100, absoluteEndsAt: 1_000, idleLifetimeMs: 5_000 },
        },
        bytes(45),
      );
      expect(
        await fixture.devices.rotate(alice, id, {
          jkt: key,
          presentedHash: bytes(45),
          newHash: bytes(46),
          at: 1_000,
        }),
      ).toBe('revoked');
    });

    it('moves the idle deadline on successful device activity without moving the absolute deadline', async () => {
      await createUser();
      const key = bytes(24);
      const idDevice = deviceId('00000000-0000-7000-8000-000000000024');
      await fixture.devices.register(
        alice,
        { ...device(key), deviceId: idDevice, publicKey: bytes(25, 65) },
        5,
      );
      const id = await fixture.devices.createFamily(
        alice,
        {
          jkt: key,
          deviceId: idDevice,
          lifetime: { issuedAt: 100, absoluteEndsAt: 5_000, idleLifetimeMs: 1_000 },
        },
        bytes(26),
      );
      await fixture.devices.touch(alice, id, 500);
      expect(await fixture.devices.getFamily(alice, id, 501)).toMatchObject({
        absoluteEndsAt: 5_000,
        idleEndsAt: 1_500,
        lastActivityAt: 500,
      });
      await fixture.devices.touch(alice, id, 1_500);
      expect((await fixture.devices.getFamily(alice, id, 1_501))?.live).toBe(false);
      expect((await fixture.devices.getFamily(alice, id, 1_501))?.lastActivityAt).toBe(500);
    });
  });
}
