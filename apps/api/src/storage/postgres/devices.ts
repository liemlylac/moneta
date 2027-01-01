import { uuidv7 } from '@moneta/schema';
import type pg from 'pg';
import { z } from 'zod';
import { AlreadyExistsError, ConflictError, NotFoundError } from '../errors.js';
import { deviceId, type DeviceId, type UserId } from '../keys.js';
import type {
  Device,
  Devices,
  FamilyId,
  NewDevice,
  RegisterResult,
  SessionFamily,
} from '../ports/devices.js';
import type { OutboxWriter } from '../ports/outbox.js';
import { assertInteger, query, type Queryable } from './client.js';
import { createOutboxWriter } from './outbox.js';
import { firstRow, inLiveUser, inUser, transaction, type Run } from './users.js';

const uuid = z.uuid();
// An id that is no UUID names no row, and Postgres would refuse to compare it.
export const isUuid = (value: string) => uuid.safeParse(value).success;

export type Session = { familyId: FamilyId; at: number };

type DeviceRow = {
  device_id: string;
  public_key: Buffer;
  certificate: Buffer;
  jkt: Buffer;
  revoked_at: Date | null;
  revocation: Buffer | null;
  deactivated_at: Date | null;
  last_active_at: Date | null;
};

type FamilyRow = {
  jkt: Buffer;
  device_id: string | null;
  ends_at: Date | null;
  issued_at?: Date | null;
  last_activity_at?: Date | null;
  absolute_ends_at?: Date | null;
  idle_lifetime_ms?: string | number | null;
  idle_ends_at?: Date | null;
  token_hash: Buffer;
  revoked: boolean;
  other_device: boolean | null;
};

const toDevice = (row: DeviceRow): Device => ({
  deviceId: deviceId(row.device_id),
  publicKey: row.public_key,
  certificate: row.certificate,
  jkt: row.jkt,
  ...(row.revoked_at && { revokedAt: row.revoked_at.getTime() }),
  ...(row.revocation && { revocation: row.revocation }),
  ...(row.deactivated_at && { deactivatedAt: row.deactivated_at.getTime() }),
  ...(row.last_active_at && { lastActiveAt: row.last_active_at.getTime() }),
});

async function readDevices(run: Run, userId: UserId, id?: DeviceId): Promise<DeviceRow[]> {
  const filter = id === undefined ? '' : ' and device_id = $2';
  const args = id === undefined ? [userId] : [userId, id];
  const { rows } = await run<Omit<DeviceRow, 'certificate'>>(
    `select * from devices where user_id = $1${filter} order by registered_at, device_id`,
    args,
  );
  const certs = await run<{ device_id: string; certificate: Buffer }>(
    `select device_id, certificate from device_certs where user_id = $1${filter}`,
    args,
  );
  const byId = new Map(certs.rows.map((row) => [row.device_id, row.certificate]));
  return rows.flatMap((row) => {
    const certificate = byId.get(row.device_id);
    return certificate ? [{ ...row, certificate }] : [];
  });
}

const isActive = (row: DeviceRow) => !row.revoked_at && !row.deactivated_at;
const isExpired = (family: FamilyRow, at: number) =>
  family.ends_at !== null && at >= family.ends_at.getTime();

export const copyDevice = ({ deviceId: id, publicKey, certificate, jkt }: NewDevice) => ({
  deviceId: id,
  publicKey: Buffer.from(publicKey),
  certificate: Buffer.from(certificate),
  jkt: Buffer.from(jkt),
});

export function assertRegistration(cap: number, session: Session | undefined): void {
  assertInteger('cap', cap, 1);
  if (session) assertInteger('at', session.at, 0);
}

async function findFamily(
  run: Run,
  userId: UserId,
  familyId: FamilyId,
  forDevice?: DeviceId,
): Promise<FamilyRow | undefined> {
  if (!isUuid(familyId)) return undefined;
  return firstRow<FamilyRow>(
    run,
    `select jkt, device_id, ends_at, issued_at, last_activity_at, absolute_ends_at,
       idle_lifetime_ms, idle_ends_at, token_hash, revoked, device_id <> $3::uuid as other_device
     from refresh_tokens where user_id = $1 and family_id = $2`,
    [userId, familyId, forDevice ?? null],
  );
}

/**
 * Needs the lock of the users row. assertKeys runs after the session check and before the
 * duplicate and cap answers; a refusal writes nothing.
 */
export async function registerLocked(
  run: Run,
  userId: UserId,
  device: ReturnType<typeof copyDevice>,
  cap: number,
  session: Session | undefined,
  assertKeys: () => Promise<void>,
): Promise<RegisterResult> {
  const { deviceId: id, publicKey, certificate, jkt } = device;
  if (session) {
    const family = await findFamily(run, userId, session.familyId, id);
    const ended =
      !family ||
      family.revoked ||
      isExpired(family, session.at) ||
      (family.issued_at && session.at < family.issued_at.getTime()) ||
      (family.absolute_ends_at !== undefined &&
        family.absolute_ends_at !== null &&
        session.at >= family.absolute_ends_at.getTime()) ||
      (family.idle_ends_at !== undefined &&
        family.idle_ends_at !== null &&
        session.at >= family.idle_ends_at.getTime());
    if (ended || family.other_device || !family.jkt.equals(jkt)) throw new NotFoundError();
  }
  await assertKeys();
  const existing = (await readDevices(run, userId, id))[0];
  if (existing) {
    const identical =
      existing.public_key.equals(publicKey) &&
      existing.certificate.equals(certificate) &&
      existing.jkt.equals(jkt);
    if (!identical || !isActive(existing)) throw new AlreadyExistsError();
  } else {
    const taken = await run(
      'select 1 from devices where user_id = $1 and (public_key = $2 or jkt = $3)',
      [userId, publicKey, jkt],
    );
    if (taken.rowCount) throw new AlreadyExistsError();
    const active = (await readDevices(run, userId)).filter(isActive);
    if (active.length >= cap) {
      return { status: 'device_limit_reached', devices: active.map(toDevice) };
    }
    await run(
      `with added as (
         insert into devices (user_id, device_id, public_key, jkt) values ($1, $2, $3, $4)
       )
       insert into device_certs (user_id, device_id, certificate) values ($1, $2, $5)`,
      [userId, id, publicKey, jkt, certificate],
    );
  }
  if (session) {
    await run(
      `update refresh_tokens set device_id = $3, ends_at = null,
         last_activity_at = case when issued_at is null then last_activity_at
           else greatest(last_activity_at, $4::timestamptz) end,
         idle_ends_at = case when idle_lifetime_ms is null then idle_ends_at
           else greatest(idle_ends_at,
             $4::timestamptz + (idle_lifetime_ms * interval '1 millisecond')) end
       where user_id = $1 and family_id = $2`,
      [userId, session.familyId, id, new Date(session.at)],
    );
  }
  return { status: 'registered' };
}

export function createDevices(
  pool: pg.Pool,
  outboxWriter: (db: Queryable) => OutboxWriter = (db) => createOutboxWriter(db, true),
): Devices {
  // Revokes the families of the key and appends the entry, in the transaction of `change`.
  function withdraw(
    userId: UserId,
    id: DeviceId,
    kind: 'device_revoked' | 'device_deactivated',
    change: (run: Run, device: DeviceRow) => Promise<boolean>,
  ): Promise<void> {
    return inUser(pool, userId, async ({ run, client }, user) => {
      if (!user) throw new NotFoundError();
      const device = (await readDevices(run, userId, id))[0];
      if (!device) throw new NotFoundError();
      if (!(await change(run, device))) return;
      await run('update refresh_tokens set revoked = true where user_id = $1 and jkt = $2', [
        userId,
        device.jkt,
      ]);
      await outboxWriter(client).append(
        { kind: 'user', key: userId },
        { kind, payload: { deviceId: id } },
      );
    });
  }
  return {
    async register(userId, device, cap, from, umkPub) {
      const input = copyDevice(device);
      const session = from && { ...from };
      const verifiedUnder = umkPub && Buffer.from(umkPub);
      assertRegistration(cap, session);
      return inLiveUser(pool, userId, ({ run }) =>
        registerLocked(run, userId, input, cap, session, async () => {
          const statement = 'select umk_pub from user_keys where user_id = $1';
          const keys = await firstRow<{ umk_pub: Buffer }>(run, statement, [userId]);
          const stale = verifiedUnder ? !keys?.umk_pub.equals(verifiedUnder) : keys !== undefined;
          if (stale) throw new ConflictError();
        }),
      );
    },
    async list(userId) {
      return transaction(pool, async ({ run }) => {
        await run('set transaction isolation level repeatable read, read only');
        return (await readDevices(run, userId)).map(toDevice);
      });
    },
    async get(userId, id) {
      return transaction(pool, async ({ run }) => {
        await run('set transaction isolation level repeatable read, read only');
        const row = (await readDevices(run, userId, id))[0];
        return row && toDevice(row);
      });
    },
    async revoke(userId, id, revocation, at) {
      const signed = Buffer.from(revocation);
      assertInteger('at', at, 0);
      await withdraw(userId, id, 'device_revoked', async (run, device) => {
        if (device.revoked_at) {
          if (!device.revocation?.equals(signed)) throw new ConflictError();
          return false;
        }
        await run(
          `update devices set revoked_at = $3, revocation = $4
           where user_id = $1 and device_id = $2`,
          [userId, id, new Date(at), signed],
        );
        return true;
      });
    },
    async deactivate(userId, id, at) {
      assertInteger('at', at, 0);
      await withdraw(userId, id, 'device_deactivated', async (run, device) => {
        if (!isActive(device)) return false;
        await run('update devices set deactivated_at = $3 where user_id = $1 and device_id = $2', [
          userId,
          id,
          new Date(at),
        ]);
        return true;
      });
    },
    async isRevoked(userId, id) {
      const { rowCount } = await query(
        pool,
        'select 1 from devices where user_id = $1 and device_id = $2 and revoked_at is not null',
        [userId, id],
      );
      return Boolean(rowCount);
    },
    async createFamily(
      userId,
      { jkt, deviceId: id, endsAt, lifetime, credentialVersion },
      tokenHash,
    ) {
      const key = Buffer.from(jkt);
      const hash = Buffer.from(tokenHash);
      if (id === undefined) assertInteger('endsAt', endsAt, 0);
      if (lifetime) {
        assertInteger('issuedAt', lifetime.issuedAt, 0);
        if (lifetime.idleLifetimeMs !== undefined)
          assertInteger('idleLifetimeMs', lifetime.idleLifetimeMs, 1);
        if (lifetime.absoluteEndsAt !== undefined)
          assertInteger('absoluteEndsAt', lifetime.absoluteEndsAt, 0);
        if (lifetime.absoluteEndsAt !== undefined && lifetime.absoluteEndsAt <= lifetime.issuedAt)
          throw new RangeError('absoluteEndsAt must follow issuedAt');
        if (endsAt !== undefined && endsAt <= lifetime.issuedAt)
          throw new RangeError('endsAt must follow issuedAt');
      }
      return inUser(pool, userId, async ({ run }, user) => {
        if (!user || user.deletedAt) throw new NotFoundError();
        if (credentialVersion !== undefined && user.version !== credentialVersion)
          throw new ConflictError();
        if (id === undefined) {
          const withdrawn = await run(
            `select 1 from devices where user_id = $1 and jkt = $2
             and (revoked_at is not null or deactivated_at is not null)`,
            [userId, key],
          );
          if (withdrawn.rowCount) throw new NotFoundError();
        } else {
          const active = await run(
            `select 1 from devices where user_id = $1 and device_id = $2 and jkt = $3
             and revoked_at is null and deactivated_at is null`,
            [userId, id, key],
          );
          if (!active.rowCount) throw new NotFoundError();
        }
        const familyId = uuidv7();
        const end = id === undefined ? new Date(endsAt) : null;
        await run(
          `insert into refresh_tokens (user_id, family_id, jkt, device_id, ends_at, token_hash,
             issued_at, last_activity_at, absolute_ends_at, idle_lifetime_ms, idle_ends_at)
           values ($1, $2, $3, $4::uuid, $5::timestamptz, $6, $7::timestamptz, $7::timestamptz,
             $8::timestamptz, $9::bigint,
             case when $9::bigint is null then null else $7::timestamptz + ($9::bigint * interval '1 millisecond') end)`,
          [
            userId,
            familyId,
            key,
            id ?? null,
            end,
            hash,
            lifetime ? new Date(lifetime.issuedAt) : null,
            lifetime?.absoluteEndsAt === undefined ? null : new Date(lifetime.absoluteEndsAt),
            lifetime?.idleLifetimeMs ?? null,
          ],
        );
        return familyId;
      });
    },
    async getFamily(userId, familyId, at): Promise<SessionFamily | undefined> {
      assertInteger('at', at, 0);
      return transaction(pool, async ({ run }) => {
        await run('set transaction isolation level repeatable read, read only');
        const family = await findFamily(run, userId, familyId);
        if (!family) return undefined;
        const id = family.device_id ? deviceId(family.device_id) : undefined;
        const deviceRow = id ? (await readDevices(run, userId, id))[0] : undefined;
        const device = deviceRow && toDevice(deviceRow);
        const absoluteEndsAt = family.absolute_ends_at?.getTime();
        const idleEndsAt = family.idle_ends_at?.getTime();
        const user = await firstRow<{ deleted_at: Date | null }>(
          run,
          'select deleted_at from users where user_id = $1',
          [userId],
        );
        const live =
          !family.revoked &&
          !!user &&
          !user.deleted_at &&
          (!family.issued_at || at >= family.issued_at.getTime()) &&
          (family.ends_at === null || at < family.ends_at.getTime()) &&
          (absoluteEndsAt === undefined || at < absoluteEndsAt) &&
          (idleEndsAt === undefined || at < idleEndsAt) &&
          (!id || (deviceRow !== undefined && isActive(deviceRow)));
        return {
          familyId,
          jkt: family.jkt,
          ...(id && { deviceId: id }),
          ...(family.ends_at && { provisionalEndsAt: family.ends_at.getTime() }),
          ...(absoluteEndsAt !== undefined && { absoluteEndsAt }),
          ...(idleEndsAt !== undefined && { idleEndsAt }),
          ...(family.issued_at && { issuedAt: family.issued_at.getTime() }),
          ...(family.last_activity_at && { lastActivityAt: family.last_activity_at.getTime() }),
          revoked: family.revoked,
          ...(device && { device }),
          live,
        };
      });
    },
    async revokeFamily(userId, familyId) {
      await inUser(pool, userId, async ({ run }, user) => {
        if (!user || !isUuid(familyId)) throw new NotFoundError();
        const { rowCount } = await run(
          'update refresh_tokens set revoked = true where user_id = $1 and family_id = $2',
          [userId, familyId],
        );
        if (!rowCount) throw new NotFoundError();
      });
    },
    async revokeFamilies(userId, except) {
      const kept = except !== undefined && isUuid(except) ? except : null;
      await inUser(pool, userId, async ({ run }, user) => {
        if (!user) throw new NotFoundError();
        await run(
          `update refresh_tokens set revoked = true
           where user_id = $1 and family_id is distinct from $2`,
          [userId, kept],
        );
      });
    },
    async rotate(userId, familyId, { jkt, presentedHash, newHash, at }) {
      const key = Buffer.from(jkt);
      const presented = Buffer.from(presentedHash);
      const next = Buffer.from(newHash);
      assertInteger('at', at, 0);
      return inUser(pool, userId, async ({ run }, user) => {
        const family = await findFamily(run, userId, familyId);
        if (!user || !family || !family.jkt.equals(key)) throw new NotFoundError();
        if (
          family.revoked ||
          isExpired(family, at) ||
          user.deletedAt ||
          (family.issued_at && at < family.issued_at.getTime()) ||
          (family.absolute_ends_at && at >= family.absolute_ends_at.getTime()) ||
          (family.idle_ends_at && at >= family.idle_ends_at.getTime())
        )
          return 'revoked';
        const change = (column: 'revoked' | 'token_hash', value: unknown) =>
          run(`update refresh_tokens set ${column} = $3 where user_id = $1 and family_id = $2`, [
            userId,
            familyId,
            value,
          ]);
        if (!presented.equals(family.token_hash)) {
          await change('revoked', true);
          return 'reuse_detected';
        }
        // An unchanged hash would keep the presented token valid.
        if (presented.equals(next)) throw new RangeError('newHash must differ');
        await run(
          `update refresh_tokens set token_hash = $3,
             last_activity_at = case when issued_at is null then last_activity_at
               else greatest(last_activity_at, $4::timestamptz) end,
             idle_ends_at = case when idle_lifetime_ms is null then null
               else greatest(idle_ends_at,
                 $4::timestamptz + (idle_lifetime_ms * interval '1 millisecond')) end
           where user_id = $1 and family_id = $2`,
          [userId, familyId, next, new Date(at)],
        );
        return 'rotated';
      });
    },
    async touch(userId, familyId, at) {
      assertInteger('at', at, 0);
      await inUser(pool, userId, async ({ run }, user) => {
        const family = await findFamily(run, userId, familyId);
        if (!user || !family) throw new NotFoundError();
        if (
          !family.device_id ||
          family.revoked ||
          user.deletedAt ||
          (family.issued_at && at < family.issued_at.getTime()) ||
          (family.absolute_ends_at && at >= family.absolute_ends_at.getTime()) ||
          (family.idle_ends_at && at >= family.idle_ends_at.getTime())
        )
          return;
        await run(
          `update devices set last_active_at = greatest(last_active_at, $3)
           where user_id = $1 and device_id = $2`,
          [userId, family.device_id, new Date(at)],
        );
        if (family.issued_at) {
          await run(
            `update refresh_tokens set
               last_activity_at = greatest(last_activity_at, $3::timestamptz),
               idle_ends_at = case when idle_lifetime_ms is null then idle_ends_at
                 else greatest(coalesce(last_activity_at, $3::timestamptz), $3::timestamptz) + (idle_lifetime_ms * interval '1 millisecond') end
             where user_id = $1 and family_id = $2`,
            [userId, familyId, new Date(at)],
          );
        }
      });
    },
  };
}
