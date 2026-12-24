import { isDeepStrictEqual } from 'node:util';
import { MAX_PENDING_ESCROW_PAIRS } from '@moneta/protocol';
import { uuidv7 } from '@moneta/schema';
import { ConflictError } from '../errors.js';
import type { UserId } from '../keys.js';
import type { ChargeId, Escrow, EscrowPair, Keys } from '../ports/keys.js';
import { registerInPartition, replaceCertificates, same } from './devices.js';
import type { UserPartitions } from './users.js';

type Row = Omit<Escrow, 'attempts'> & { attempts: number; charges: Set<ChargeId> };

const emptyRow = (): Row => ({ pending: [], attempts: 0, charges: new Set() });

function removePairs(row: Row): void {
  delete row.active;
  row.pending = [];
}

function setAttempts(row: Row, attempts: number): void {
  row.attempts = attempts;
  row.charges.clear();
}

// No escrow operation awaits between its read and its write, so each one is atomic.
export function createMemoryKeys(partitions: UserPartitions): Keys {
  const rows = new Map<UserId, Row>();
  function rowOf(userId: UserId): Row {
    const row = rows.get(userId) ?? emptyRow();
    rows.set(userId, row);
    return row;
  }
  return {
    initialize(userId, input, newDevice, cap, from) {
      const keys = structuredClone(input);
      const device = structuredClone(newDevice);
      const session = from && { ...from };
      return partitions.write(userId, () => {
        const partition = partitions.live(userId);
        const stored = partition.keys;
        const result = registerInPartition(partition, device, cap, session, () => {
          if (!stored) return;
          const repeated =
            same(stored.umkPub, keys.umkPub) &&
            same(stored.uekBinding, keys.uekBinding) &&
            same(stored.backupBlob, keys.backupBlob) &&
            same(partition.devices.get(device.deviceId)?.certificate, device.certificate);
          if (!repeated) throw new ConflictError();
        });
        if (result.status === 'registered') partition.keys ??= { ...keys, rotations: [] };
        return result;
      });
    },
    async getPublished(userId) {
      const keys = partitions.rows.get(userId)?.keys;
      if (!keys) return undefined;
      const { umkPub, uekBinding, rotations, handleClaim } = keys;
      return structuredClone({
        umkPub,
        uekBinding,
        rotations,
        ...(handleClaim && { handleClaim }),
      });
    },
    async getBackup(userId) {
      return structuredClone(partitions.rows.get(userId)?.keys?.backupBlob);
    },
    putBackup(userId, umkPub, backupBlob) {
      const named = new Uint8Array(umkPub);
      const blob = new Uint8Array(backupBlob);
      return partitions.write(userId, () => {
        const { keys } = partitions.live(userId);
        if (!keys || !same(keys.umkPub, named)) throw new ConflictError();
        keys.backupBlob = blob;
      });
    },
    rotate(userId, input) {
      const request = structuredClone(input);
      // The order sent must not tell a repeat from another rotation.
      request.certificates.sort((a, b) => a.deviceId.localeCompare(b.deviceId));
      return partitions.write(userId, () => {
        const partition = partitions.live(userId);
        const { keys } = partition;
        if (keys && isDeepStrictEqual(keys.lastRotation, request)) return;
        if (!keys || !same(keys.umkPub, request.umkPub)) throw new ConflictError();
        replaceCertificates(partition, request.certificates);
        const { newUmkPub, uekBinding, backupBlob, rotation, handleClaim } = request;
        partition.keys = {
          umkPub: newUmkPub,
          uekBinding,
          backupBlob,
          rotations: [...keys.rotations, rotation],
          ...(handleClaim && { handleClaim }),
          lastRotation: request,
        };
      });
    },
    async putPendingEscrow(userId, { opaqueRecord, pepper }, keepPairId) {
      const pair: EscrowPair = {
        pairId: uuidv7(),
        opaqueRecord: new Uint8Array(opaqueRecord),
        pepper: new Uint8Array(pepper),
      };
      const row = rowOf(userId);
      row.pending.push(pair);
      if (row.pending.length > MAX_PENDING_ESCROW_PAIRS) {
        const oldest = row.pending.findIndex(({ pairId }) => pairId !== keepPairId);
        row.pending.splice(oldest, 1);
      }
      return pair.pairId;
    },
    async confirmPendingEscrow(userId, pairId) {
      const row = rows.get(userId);
      if (row?.active?.pairId === pairId) return;
      const index = row?.pending.findIndex((pair) => pair.pairId === pairId) ?? -1;
      const pair = row?.pending[index];
      if (!row || !pair) throw new ConflictError();
      row.active = pair;
      row.pending = row.pending.slice(index + 1);
      setAttempts(row, 0);
    },
    async getEscrow(userId) {
      const { active, pending, attempts } = rows.get(userId) ?? emptyRow();
      return structuredClone({ ...(active && { active }), pending, attempts });
    },
    async deleteEscrow(userId) {
      const row = rows.get(userId);
      if (row) removePairs(row);
    },
    async chargeAttempt(userId, max) {
      if (!Number.isSafeInteger(max) || max < 1) throw new RangeError('max must be positive');
      const row = rows.get(userId);
      if (!row) return { status: 'no_pair' };
      if (row.attempts >= max) {
        removePairs(row);
        setAttempts(row, max - 1);
        return { status: 'locked' };
      }
      if (!row.active && row.pending.length === 0) return { status: 'no_pair' };
      const chargeId = uuidv7();
      row.attempts += 1;
      row.charges.add(chargeId);
      return { status: 'charged', chargeId };
    },
    async refundAttempt(userId, chargeId) {
      const row = rows.get(userId);
      if (row?.charges.delete(chargeId)) row.attempts -= 1;
    },
    async resetAttempts(userId) {
      const row = rows.get(userId);
      if (row) setAttempts(row, 0);
    },
  };
}
