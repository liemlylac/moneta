import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deviceId } from '../../../src/storage/keys.js';
import type { Devices } from '../../../src/storage/ports/devices.js';
import type { KeyRotation, Keys } from '../../../src/storage/ports/keys.js';
import type { StorageHandle } from '../../../src/storage/storage.js';
import { account, alice, bob, bytes, plain } from './users.js';

const uuid = (n: number) => deviceId(`00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
const phone = uuid(1);
const laptop = uuid(2);
const device = (n = 1) => ({
  deviceId: uuid(n),
  publicKey: bytes(n, 65),
  certificate: bytes(n + 10, 200),
  jkt: bytes(n + 20),
});
const newKeys = (n = 30) => ({
  umkPub: bytes(n),
  uekBinding: bytes(n + 1, 96),
  backupBlob: bytes(n + 2, 113),
});
const certified = (n: number, seed = 60) => ({
  deviceId: uuid(n),
  certificate: bytes(seed + n, 200),
});
const rotation = (from = 30, to = 40, devices = [1, 2]): KeyRotation => ({
  ...newKeys(to),
  umkPub: bytes(from),
  newUmkPub: bytes(to),
  rotation: bytes(to + 3, 128),
  certificates: devices.map((n) => certified(n, to)),
});
const published = (n = 30, rotations: number[] = []) => ({
  umkPub: plain(bytes(n)),
  uekBinding: plain(bytes(n + 1, 96)),
  rotations: rotations.map((to) => plain(bytes(to + 3, 128))),
  backupBlob: plain(bytes(n + 2, 113)),
});
const registered = { status: 'registered' };
const conflict = { kind: 'conflict' };
const notFound = { kind: 'not_found' };

// Starts the calls in the given or the reverse order; results keep the given order.
function settle(calls: (() => Promise<unknown>)[], reversed: boolean) {
  const started = (reversed ? [...calls].reverse() : calls).map((call) => call());
  return Promise.allSettled(reversed ? started.reverse() : started);
}
const outcome = (result: PromiseSettledResult<unknown> | undefined) =>
  result?.status === 'fulfilled'
    ? ((result.value as { status?: string } | undefined)?.status ?? 'done')
    : (result?.reason as { kind: string }).kind;
const orders = [false, true];

export function keyUploadSuite(
  factory: (hooks: { onAppend?: () => Promise<void> }) => StorageHandle,
): void {
  describe('keys: upload and rotation', () => {
    let handle: StorageHandle;
    let keys: Keys;
    let devices: Devices;
    let onAppend: () => Promise<void>;
    beforeEach(async () => {
      onAppend = async () => {};
      handle = factory({ onAppend: () => onAppend() });
      ({ keys, devices } = handle.storage);
      await handle.storage.users.create(account(alice));
      await handle.storage.users.create(account(bob, 2));
    });
    afterEach(() => handle.close());

    const events = () => handle.storage.outbox.claim({ kind: 'user', key: alice }, 10, 60_000);
    const stored = async (user = alice) => {
      const current = await keys.getPublished(user);
      return (
        current && {
          umkPub: plain(current.umkPub),
          uekBinding: plain(current.uekBinding),
          rotations: current.rotations.map(plain),
          ...(current.handleClaim && { handleClaim: plain(current.handleClaim) }),
          backupBlob: plain(await keys.getBackup(user)),
        }
      );
    };
    const certificates = async () =>
      (await devices.list(alice))
        .map((row) => ({
          id: row.deviceId,
          certificate: plain(row.certificate),
          active: row.revokedAt === undefined && row.deactivatedAt === undefined,
        }))
        .sort((a, b) => a.id.localeCompare(b.id));
    const held = (n: number, seed = 10, active = true) => ({
      id: uuid(n),
      certificate: plain(bytes(seed + n, 200)),
      active,
    });
    const snapshot = async () => ({ keys: await stored(), devices: await certificates() });
    const refused = async (call: () => Promise<unknown>, error: object) => {
      const before = await snapshot();
      await expect(call()).rejects.toMatchObject(error);
      expect(await snapshot()).toStrictEqual(before);
    };
    const provisional = (token = 50, key = 1, user = alice) =>
      devices.createFamily(user, { jkt: device(key).jkt, endsAt: 100 }, bytes(token));
    // Rotating after endsAt tells a promoted family from a provisional one.
    const session = (familyId: string, from: number, key = 1, at = 100) =>
      devices.rotate(alice, familyId, {
        jkt: device(key).jkt,
        presentedHash: bytes(from),
        newHash: bytes(from + 1),
        at,
      });
    const first = (n = 1, cap = 5, familyId?: string, seed = 30) =>
      keys.initialize(
        alice,
        newKeys(seed),
        device(n),
        cap,
        familyId === undefined ? undefined : { familyId, at: 1 },
      );
    const two = async () => {
      await first();
      await devices.register(alice, device(2), 5, undefined, bytes(30));
    };

    it('stores keys, device and session together, as copies, for one user', async () => {
      expect(await keys.getPublished(alice)).toBeUndefined();
      expect(await keys.getBackup(alice)).toBeUndefined();
      await refused(() => keys.putBackup(alice, bytes(30), bytes(5, 113)), conflict);
      await refused(() => keys.rotate(alice, rotation(30, 40, [])), conflict);
      await refused(() => devices.register(alice, device(), 5, undefined, bytes(30)), conflict);
      const familyId = await provisional();
      const [material, input] = [newKeys(), device()];
      const call = keys.initialize(alice, material, input, 5, { familyId, at: 1 });
      for (const value of [...Object.values(material), input.certificate, input.jkt]) value.fill(0);
      expect(await call).toStrictEqual(registered);
      (await keys.getPublished(alice))?.umkPub.fill(0);
      (await keys.getBackup(alice))?.fill(0);
      expect(await snapshot()).toStrictEqual({ keys: published(), devices: [held(1)] });
      expect(await session(familyId, 50)).toBe('rotated');
      expect(await stored(bob)).toBeUndefined();
      expect(await devices.list(bob)).toEqual([]);
      expect(await events()).toEqual([]);
    });

    it('repeats identically, and conflicts on anything else', async () => {
      await first();
      const before = await snapshot();
      const familyId = await provisional();
      expect(await first(1, 1, familyId)).toStrictEqual(registered);
      expect(await snapshot()).toStrictEqual(before);
      expect(await session(familyId, 50)).toBe('rotated');
      for (const field of ['umkPub', 'uekBinding', 'backupBlob'] as const) {
        const other = { ...newKeys(), [field]: bytes(9) };
        await refused(() => keys.initialize(alice, other, device(), 5), conflict);
      }
      const recertified = { ...device(), certificate: bytes(9, 200) };
      await refused(() => keys.initialize(alice, newKeys(), recertified, 5), conflict);
      await refused(() => first(2), conflict);
      await refused(() => first(2, 1), conflict);
      await devices.deactivate(alice, phone, 5);
      await refused(() => first(), { kind: 'already_exists' });
    });

    it('stores nothing when the cap, the session or the device refuses', async () => {
      await devices.register(alice, device(2), 5);
      const [own, other] = [await provisional(), await provisional(70, 3)];
      const before = await snapshot();
      expect(await first(1, 1, own)).toMatchObject({
        status: 'device_limit_reached',
        devices: [{ deviceId: laptop }],
      });
      expect(await snapshot()).toStrictEqual(before);
      await refused(() => first(1, 5, other), notFound);
      await refused(() => first(1, 5, 'unknown'), notFound);
      await refused(() => first(1, 0), { name: 'RangeError' });
      const clash = { ...device(), jkt: device(2).jkt };
      await refused(() => keys.initialize(alice, newKeys(), clash, 5), { kind: 'already_exists' });
      expect(await session(own, 50)).toBe('revoked');
      expect(await session(other, 70, 3)).toBe('revoked');
      await handle.storage.users.markDeleted(alice, 5);
      await refused(() => first(), notFound);
      await refused(() => keys.putBackup(alice, bytes(30), bytes(5, 113)), notFound);
      await refused(() => keys.rotate(alice, rotation()), notFound);
    });

    it.each(orders)('lets one of two first uploads win (reversed: %s)', async (reversed) => {
      const results = await settle(
        [() => first(1, 5, undefined, 30), () => first(2, 5, undefined, 40)],
        reversed,
      );
      const second = outcome(results[0]) !== 'registered';
      expect(results.map(outcome)).toEqual(
        second ? ['conflict', 'registered'] : ['registered', 'conflict'],
      );
      expect(await snapshot()).toStrictEqual(
        second
          ? { keys: published(40), devices: [held(2)] }
          : { keys: published(30), devices: [held(1)] },
      );
      const winner = () => (second ? first(2, 5, undefined, 40) : first());
      const repeats = await settle([winner, winner], reversed);
      expect(repeats.map(outcome)).toEqual(['registered', 'registered']);
    });

    it.each(orders)('races a first upload with a registration (reversed: %s)', async (reversed) => {
      const results = await settle(
        [() => first(1, 1), () => devices.register(alice, device(2), 1)],
        reversed,
      );
      const uploaded = outcome(results[0]) === 'registered';
      expect(results.map(outcome)).toEqual(
        uploaded ? ['registered', 'conflict'] : ['device_limit_reached', 'registered'],
      );
      expect(await snapshot()).toStrictEqual(
        !uploaded
          ? { keys: undefined, devices: [held(2)] }
          : { keys: published(), devices: [held(1)] },
      );
    });

    it('rotates keys, backup and certificates, and keeps history and sessions', async () => {
      const familyId = await provisional();
      await first(1, 5, familyId);
      await devices.register(alice, device(2), 5, undefined, bytes(30));
      await devices.register(alice, device(3), 5, undefined, bytes(30));
      await devices.deactivate(alice, uuid(3), 5);
      const waiting = await provisional(70, 4);
      await events();
      const input = { ...rotation(), handleClaim: bytes(7, 100) };
      const call = keys.rotate(alice, input);
      input.newUmkPub.fill(0);
      input.certificates[0]?.certificate.fill(0);
      input.handleClaim.fill(0);
      await call;
      (await keys.getPublished(alice))?.rotations[0]?.fill(0);
      expect(await snapshot()).toStrictEqual({
        keys: { ...published(40, [40]), handleClaim: plain(bytes(7, 100)) },
        devices: [held(1, 40), held(2, 40), held(3, 10, false)],
      });
      expect(await session(familyId, 50)).toBe('rotated');
      expect(await session(waiting, 70, 4, 1)).toBe('rotated');
      expect(await events()).toEqual([]);
      await keys.rotate(alice, rotation(40, 80));
      expect(await stored()).toStrictEqual(published(80, [40, 80]));
    });

    it('accepts a repeat of the last rotation without undoing later writes', async () => {
      await two();
      await keys.rotate(alice, rotation());
      const blob = bytes(5, 113);
      const call = keys.putBackup(alice, bytes(40), blob);
      blob.fill(0);
      await call;
      expect(plain(await keys.getBackup(alice))).toEqual(plain(bytes(5, 113)));
      const before = await snapshot();
      await keys.rotate(alice, rotation(30, 40, [2, 1]));
      expect(await snapshot()).toStrictEqual(before);
      for (const changed of [
        { backupBlob: bytes(9, 113) },
        { uekBinding: bytes(9, 96) },
        { rotation: bytes(9, 128) },
        { handleClaim: bytes(9, 100) },
        { certificates: [certified(1, 80), certified(2, 80)] },
      ]) {
        await refused(() => keys.rotate(alice, { ...rotation(), ...changed }), conflict);
      }
      await keys.rotate(alice, rotation(40, 80));
      await refused(() => keys.rotate(alice, rotation()), conflict);
    });

    it('refuses a stale key and a registration verified under another one', async () => {
      await two();
      // A missing, extra, repeated or other device.
      for (const named of [[1], [1, 2, 3], [1, 1], [1, 3]]) {
        await refused(() => keys.rotate(alice, rotation(30, 40, named)), conflict);
      }
      await refused(() => keys.rotate(alice, rotation(31)), conflict);
      await refused(() => devices.register(alice, device(3), 5), conflict);
      await keys.rotate(alice, rotation());
      const late = () => devices.register(alice, device(3), 5, undefined, bytes(30));
      await refused(late, conflict);
      const current = { ...device(), certificate: bytes(41, 200) };
      expect(await devices.register(alice, current, 5, undefined, bytes(40))).toStrictEqual(
        registered,
      );
    });

    it.each(orders)('lets one of two rotations win (reversed: %s)', async (reversed) => {
      await two();
      const results = await settle(
        [() => keys.rotate(alice, rotation(30, 40)), () => keys.rotate(alice, rotation(30, 80))],
        reversed,
      );
      const second = outcome(results[0]) !== 'done';
      expect(results.map(outcome)).toEqual(second ? ['conflict', 'done'] : ['done', 'conflict']);
      const to = second ? 80 : 40;
      expect(await snapshot()).toStrictEqual({
        keys: published(to, [to]),
        devices: [held(1, to), held(2, to)],
      });
    });

    it.each(orders)('never adds a stale device to a rotation (reversed: %s)', async (reversed) => {
      await two();
      const results = await settle(
        [
          () => keys.rotate(alice, rotation()),
          () => devices.register(alice, device(3), 5, undefined, bytes(30)),
        ],
        reversed,
      );
      const added = outcome(results[0]) !== 'done';
      expect(results.map(outcome)).toEqual(
        added ? ['conflict', 'registered'] : ['done', 'conflict'],
      );
      expect(await snapshot()).toStrictEqual(
        added
          ? { keys: published(), devices: [held(1), held(2), held(3)] }
          : { keys: published(40, [40]), devices: [held(1, 40), held(2, 40)] },
      );
    });

    it('replaces a backup before rotation and refuses a stale write afterwards', async () => {
      await two();
      await keys.putBackup(alice, bytes(30), bytes(5, 113));
      expect(plain(await keys.getBackup(alice))).toEqual(plain(bytes(5, 113)));
      await keys.rotate(alice, rotation());
      await refused(() => keys.putBackup(alice, bytes(30), bytes(6, 113)), conflict);
    });

    it.each(orders)(
      'never writes an old backup after a rotation (reversed: %s)',
      async (reversed) => {
        await two();
        const results = await settle(
          [
            () => keys.rotate(alice, rotation()),
            () => keys.putBackup(alice, bytes(30), bytes(5, 113)),
          ],
          reversed,
        );
        expect(outcome(results[0])).toBe('done');
        expect(['done', 'conflict']).toContain(outcome(results[1]));
        expect(await stored()).toStrictEqual(published(40, [40]));
      },
    );

    const withdrawals = ['revoke', 'deactivate'] as const;
    const withdraw = (kind: (typeof withdrawals)[number]) =>
      kind === 'revoke'
        ? devices.revoke(alice, phone, bytes(90, 64), 5)
        : devices.deactivate(alice, phone, 5);
    it.each(withdrawals)('rotates the remaining device after %s', async (kind) => {
      await two();
      await withdraw(kind);
      await keys.rotate(alice, rotation(30, 40, [2]));
      expect(await snapshot()).toStrictEqual({
        keys: published(40, [40]),
        devices: [held(1, 10, false), held(2, 40)],
      });
    });

    it.each(withdrawals)('waits for a pending %s before rotating', async (kind) => {
      await two();
      let entered!: () => void;
      let release!: () => void;
      const waiting = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const heldAppend = new Promise<void>((resolve) => {
        release = resolve;
      });
      onAppend = async () => {
        entered();
        await heldAppend;
      };
      const withdrawing = withdraw(kind);
      await waiting;
      let settled = false;
      const rotating = keys.rotate(alice, rotation(30, 40, [2])).finally(() => {
        settled = true;
      });
      const results = Promise.allSettled([withdrawing, rotating]);
      try {
        await new Promise((resolve) => setImmediate(resolve));
        expect(settled).toBe(false);
      } finally {
        release();
        await results;
      }
      expect((await results).map(outcome)).toEqual(['done', 'done']);
    });

    // The withdrawal waits on its outbox append while the rotation is already queued.
    const racing = withdrawals.flatMap((kind) =>
      orders.flatMap((reversed) => [[1, 2], [2]].map((named) => [kind, reversed, named] as const)),
    );

    it.each(racing)(
      'keeps a %s device withdrawn (reversed: %s, rotation of %j)',
      async (kind, reversed, named) => {
        await two();
        onAppend = () => new Promise((resolve) => setImmediate(resolve));
        const results = await settle(
          [() => keys.rotate(alice, rotation(30, 40, [...named])), () => withdraw(kind)],
          reversed,
        );
        const rotated = outcome(results[0]) === 'done';
        expect(results.map(outcome)).toEqual([rotated ? 'done' : 'conflict', 'done']);
        const seed = rotated ? 40 : 10;
        expect(await snapshot()).toStrictEqual({
          keys: rotated ? published(40, [40]) : published(),
          devices: [held(1, named.length === 2 && rotated ? 40 : 10, false), held(2, seed)],
        });
        expect(await events()).toHaveLength(1);
      },
    );

    const failing = withdrawals.flatMap((kind) => orders.map((order) => [kind, order] as const));

    it.each(failing)('keeps the set when a %s append fails (reversed: %s)', async (kind, order) => {
      await two();
      onAppend = () => Promise.reject(new Error('append failed'));
      const [withdrawal, without] = await settle(
        [() => withdraw(kind), () => keys.rotate(alice, rotation(30, 40, [2]))],
        order,
      );
      expect(withdrawal?.status).toBe('rejected');
      expect(without && outcome(without)).toBe('conflict');
      expect(await snapshot()).toStrictEqual({ keys: published(), devices: [held(1), held(2)] });
      // A rotation appends nothing, so a failing outbox does not stop it.
      await keys.rotate(alice, rotation());
      expect(await stored()).toStrictEqual(published(40, [40]));
      expect(await events()).toEqual([]);
    });
  });
}
