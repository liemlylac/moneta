import { MAX_PENDING_ESCROW_PAIRS } from '@moneta/protocol';
import { uuidv7 } from '@moneta/schema';
import type pg from 'pg';
import { ConflictError } from '../errors.js';
import type { UserId } from '../keys.js';
import type { EscrowPair, KeyRotation, Keys } from '../ports/keys.js';
import { assertInteger, query } from './client.js';
import { assertRegistration, copyDevice, isUuid, registerLocked } from './devices.js';
import { firstRow, inLiveUser, transaction, type Run } from './users.js';

type KeyRow = {
  umk_pub: Buffer;
  uek_binding: Buffer;
  backup_blob: Buffer;
  rotations: Buffer[];
  handle_claim: Buffer | null;
};

type EscrowRow = { attempts: number; active_pair_id: string | null };
type PairRow = { pair_id: string; opaque_record: Buffer; pepper: Buffer };

function nextPairId(largest?: string): string {
  const fresh = uuidv7();
  if (largest === undefined || fresh > largest) return fresh;
  // Advance the UUIDv7 counter without changing its version or variant.
  const previous = BigInt('0x' + largest.replaceAll('-', ''));
  const tailMask = (1n << 62n) - 1n;
  const counter = (((previous >> 64n) & 0xfffn) << 62n) | (previous & tailMask);
  const next = counter + 1n;
  const timestamp = (previous >> 80n) + (next >> 74n);
  if (timestamp >= 1n << 48n) throw new ConflictError();
  const value =
    (timestamp << 80n) |
    (7n << 76n) |
    (((next >> 62n) & 0xfffn) << 64n) |
    (2n << 62n) |
    (next & tailMask);
  const hex = value.toString(16).padStart(32, '0');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

const encode = (value: Uint8Array) => Buffer.from(value).toString('base64');
const decode = (value: string) => Buffer.from(value, 'base64');

// The form kept as last_rotation: jsonb equality then recognises a repeat, whatever order it was sent.
function encodeRotation(rotation: KeyRotation) {
  return {
    umkPub: encode(rotation.umkPub),
    newUmkPub: encode(rotation.newUmkPub),
    uekBinding: encode(rotation.uekBinding),
    backupBlob: encode(rotation.backupBlob),
    rotation: encode(rotation.rotation),
    ...(rotation.handleClaim && { handleClaim: encode(rotation.handleClaim) }),
    certificates: rotation.certificates
      .map(({ deviceId, certificate }) => ({ deviceId, certificate: encode(certificate) }))
      .sort((a, b) => a.deviceId.localeCompare(b.deviceId)),
  };
}

async function replaceCertificates(
  run: Run,
  userId: UserId,
  certificates: ReturnType<typeof encodeRotation>['certificates'],
): Promise<void> {
  const { rows } = await run<{ device_id: string }>(
    `select device_id from devices
     where user_id = $1 and revoked_at is null and deactivated_at is null`,
    [userId],
  );
  const named = new Set<string>(certificates.map(({ deviceId }) => deviceId));
  const exact =
    certificates.length === rows.length && rows.every(({ device_id }) => named.has(device_id));
  if (!exact) throw new ConflictError();
  await run(
    `update device_certs as cert set certificate = next.certificate
     from unnest($2::uuid[], $3::bytea[]) as next(device_id, certificate)
     where cert.user_id = $1 and cert.device_id = next.device_id`,
    [
      userId,
      certificates.map(({ deviceId }) => deviceId),
      certificates.map(({ certificate }) => decode(certificate)),
    ],
  );
}

// The escrow row is the lock of every escrow write; a user without one has no escrow state.
async function lockEscrow(run: Run, userId: UserId): Promise<EscrowRow | undefined> {
  const statement = 'select attempts, active_pair_id from escrow where user_id = $1 for update';
  return firstRow<EscrowRow>(run, statement, [userId]);
}

async function removePairs(run: Run, userId: UserId): Promise<void> {
  await run('delete from escrow_pairs where user_id = $1', [userId]);
  await run('update escrow set active_pair_id = null where user_id = $1', [userId]);
}

async function setAttempts(run: Run, userId: UserId, attempts: number): Promise<void> {
  await run('update escrow set attempts = $2 where user_id = $1', [userId, attempts]);
  await run('delete from escrow_charges where user_id = $1', [userId]);
}

export function createKeys(pool: pg.Pool): Keys {
  const readKeys = async (userId: UserId) =>
    (await query<KeyRow>(pool, 'select * from user_keys where user_id = $1', [userId])).rows[0];
  // Does nothing for a user without escrow state.
  const withEscrow = (userId: UserId, work: (run: Run) => Promise<void>) =>
    transaction(pool, async ({ run }) => {
      if (await lockEscrow(run, userId)) await work(run);
    });
  return {
    async initialize(userId, keys, newDevice, cap, from) {
      const umkPub = Buffer.from(keys.umkPub);
      const uekBinding = Buffer.from(keys.uekBinding);
      const backupBlob = Buffer.from(keys.backupBlob);
      const device = copyDevice(newDevice);
      const session = from && { ...from };
      assertRegistration(cap, session);
      return inLiveUser(pool, userId, async ({ run }) => {
        const stored = await firstRow<KeyRow>(run, 'select * from user_keys where user_id = $1', [
          userId,
        ]);
        const result = await registerLocked(run, userId, device, cap, session, async () => {
          if (!stored) return;
          const cert = await firstRow<{ certificate: Buffer }>(
            run,
            'select certificate from device_certs where user_id = $1 and device_id = $2',
            [userId, device.deviceId],
          );
          const repeated =
            stored.umk_pub.equals(umkPub) &&
            stored.uek_binding.equals(uekBinding) &&
            stored.backup_blob.equals(backupBlob) &&
            cert?.certificate.equals(device.certificate);
          if (!repeated) throw new ConflictError();
        });
        if (result.status === 'registered' && !stored) {
          await run(
            `insert into user_keys (user_id, umk_pub, uek_binding, backup_blob)
             values ($1, $2, $3, $4)`,
            [userId, umkPub, uekBinding, backupBlob],
          );
        }
        return result;
      });
    },
    async getPublished(userId) {
      const row = await readKeys(userId);
      return (
        row && {
          umkPub: row.umk_pub,
          uekBinding: row.uek_binding,
          rotations: row.rotations,
          ...(row.handle_claim && { handleClaim: row.handle_claim }),
        }
      );
    },
    async getBackup(userId) {
      return (await readKeys(userId))?.backup_blob;
    },
    async putBackup(userId, umkPub, backupBlob) {
      const named = Buffer.from(umkPub);
      const blob = Buffer.from(backupBlob);
      await inLiveUser(pool, userId, async ({ run }) => {
        const { rowCount } = await run(
          'update user_keys set backup_blob = $3 where user_id = $1 and umk_pub = $2',
          [userId, named, blob],
        );
        if (!rowCount) throw new ConflictError();
      });
    },
    async rotate(userId, rotation) {
      const request = encodeRotation(rotation);
      const stored = JSON.stringify(request);
      await inLiveUser(pool, userId, async ({ run }) => {
        const keys = await firstRow<{ umk_pub: Buffer; repeated: boolean | null }>(
          run,
          'select umk_pub, last_rotation = $2::jsonb as repeated from user_keys where user_id = $1',
          [userId, stored],
        );
        if (keys?.repeated) return;
        if (!keys?.umk_pub.equals(decode(request.umkPub))) throw new ConflictError();
        await replaceCertificates(run, userId, request.certificates);
        await run(
          `update user_keys set umk_pub = $2, uek_binding = $3, backup_blob = $4,
             handle_claim = $5, rotations = array_append(rotations, $6::bytea),
             last_rotation = $7::jsonb
           where user_id = $1`,
          [
            userId,
            decode(request.newUmkPub),
            decode(request.uekBinding),
            decode(request.backupBlob),
            request.handleClaim === undefined ? null : decode(request.handleClaim),
            decode(request.rotation),
            stored,
          ],
        );
      });
    },
    async putPendingEscrow(userId, { opaqueRecord, pepper }, keepPairId) {
      const record = Buffer.from(opaqueRecord);
      const secret = Buffer.from(pepper);
      return transaction(pool, async ({ run }) => {
        // Creates the row or locks it.
        await run(
          `insert into escrow (user_id) values ($1)
           on conflict (user_id) do update set user_id = excluded.user_id`,
          [userId],
        );
        const escrow = await lockEscrow(run, userId);
        const { rows } = await run<{ pair_id: string }>(
          'select pair_id from escrow_pairs where user_id = $1 order by pair_id',
          [userId],
        );
        const pairId = nextPairId(rows.at(-1)?.pair_id);
        await run(
          `insert into escrow_pairs (user_id, pair_id, opaque_record, pepper)
           values ($1, $2, $3, $4)`,
          [userId, pairId, record, secret],
        );
        const pending = rows.filter(({ pair_id }) => pair_id !== escrow?.active_pair_id);
        if (pending.length >= MAX_PENDING_ESCROW_PAIRS) {
          const oldest = pending.find(({ pair_id }) => pair_id !== keepPairId);
          await run('delete from escrow_pairs where user_id = $1 and pair_id = $2', [
            userId,
            oldest?.pair_id,
          ]);
        }
        return pairId;
      });
    },
    async confirmPendingEscrow(userId, pairId) {
      if (!isUuid(pairId)) throw new ConflictError();
      await transaction(pool, async ({ run }) => {
        const row = await lockEscrow(run, userId);
        if (!row) throw new ConflictError();
        if (row.active_pair_id === pairId) return;
        const found = await run('select 1 from escrow_pairs where user_id = $1 and pair_id = $2', [
          userId,
          pairId,
        ]);
        if (!found.rowCount) throw new ConflictError();
        await run('delete from escrow_pairs where user_id = $1 and pair_id < $2', [userId, pairId]);
        await run('update escrow set active_pair_id = $2 where user_id = $1', [userId, pairId]);
        await setAttempts(run, userId, 0);
      });
    },
    async getEscrow(userId) {
      return transaction(pool, async ({ run }) => {
        await run('set transaction isolation level repeatable read, read only');
        const escrow = await firstRow<EscrowRow>(
          run,
          'select attempts, active_pair_id from escrow where user_id = $1',
          [userId],
        );
        if (!escrow) return { pending: [], attempts: 0 };
        const { rows } = await run<PairRow>(
          'select pair_id, opaque_record, pepper from escrow_pairs where user_id = $1 order by pair_id',
          [userId],
        );
        let active: EscrowPair | undefined;
        const pending: EscrowPair[] = [];
        for (const { pair_id: pairId, opaque_record: opaqueRecord, pepper } of rows) {
          const pair = { pairId, opaqueRecord, pepper };
          if (pairId === escrow.active_pair_id) active = pair;
          else pending.push(pair);
        }
        return { ...(active && { active }), pending, attempts: escrow.attempts };
      });
    },
    async deleteEscrow(userId) {
      await withEscrow(userId, (run) => removePairs(run, userId));
    },
    async chargeAttempt(userId, max) {
      assertInteger('max', max, 1);
      return transaction(pool, async ({ run }) => {
        const row = await lockEscrow(run, userId);
        if (!row) return { status: 'no_pair' };
        if (row.attempts >= max) {
          await removePairs(run, userId);
          await setAttempts(run, userId, max - 1);
          return { status: 'locked' };
        }
        const pairs = await run('select 1 from escrow_pairs where user_id = $1 limit 1', [userId]);
        if (!pairs.rowCount) return { status: 'no_pair' };
        const chargeId = uuidv7();
        await run('update escrow set attempts = attempts + 1 where user_id = $1', [userId]);
        await run('insert into escrow_charges (user_id, charge_id) values ($1, $2)', [
          userId,
          chargeId,
        ]);
        return { status: 'charged', chargeId };
      });
    },
    async refundAttempt(userId, chargeId) {
      if (!isUuid(chargeId)) return;
      await withEscrow(userId, async (run) => {
        const { rowCount } = await run(
          'delete from escrow_charges where user_id = $1 and charge_id = $2',
          [userId, chargeId],
        );
        if (!rowCount) return;
        await run('update escrow set attempts = attempts - 1 where user_id = $1', [userId]);
      });
    },
    async resetAttempts(userId) {
      await withEscrow(userId, (run) => setAttempts(run, userId, 0));
    },
  };
}
