import { AlreadyExistsError, ConflictError, NotFoundError } from '../errors.js';
import type { DeviceId, UserId } from '../keys.js';
import type { Device, FamilyId } from '../ports/devices.js';
import type { KeyRotation, PublishedKeys } from '../ports/keys.js';
import type { User, Users } from '../ports/users.js';

export type Family = {
  jkt: Uint8Array;
  deviceId?: DeviceId;
  endsAt?: number;
  issuedAt?: number;
  lastActivityAt?: number;
  absoluteEndsAt?: number;
  idleLifetimeMs?: number;
  idleEndsAt?: number;
  tokenHash: Uint8Array;
  revoked: boolean;
};

export type UserPartition = {
  user: User;
  devices: Map<DeviceId, Device>;
  families: Map<FamilyId, Family>;
  keys?: PublishedKeys & { backupBlob: Uint8Array; lastRotation?: KeyRotation };
};

export function createUserPartitions() {
  const rows = new Map<UserId, UserPartition>();
  const tails = new Map<UserId, Promise<unknown>>();
  return {
    rows,
    tails,
    // Writes to one partition run one at a time, as under a row lock.
    write<T>(userId: UserId, operation: () => T | Promise<T>): Promise<T> {
      const result = (tails.get(userId) ?? Promise.resolve()).then(operation);
      const settled = () => {
        if (tails.get(userId) === tail) tails.delete(userId);
      };
      const tail: Promise<void> = result.then(settled, settled);
      tails.set(userId, tail);
      return result;
    },
    live(userId: UserId): UserPartition {
      const partition = rows.get(userId);
      if (!partition || partition.user.deletedAt !== undefined) throw new NotFoundError();
      return partition;
    },
  };
}

export type UserPartitions = ReturnType<typeof createUserPartitions>;

export function assertTime(at: number): void {
  if (!Number.isSafeInteger(at) || at < 0) throw new RangeError('at must be a timestamp');
}

export function createMemoryUsers(partitions: UserPartitions): Users {
  return {
    create({ userId, emailHash, opaqueRecord }) {
      const record = opaqueRecord && new Uint8Array(opaqueRecord);
      return partitions.write(userId, () => {
        if (partitions.rows.has(userId)) throw new AlreadyExistsError();
        partitions.rows.set(userId, {
          user: { userId, emailHash, ...(record && { opaqueRecord: record }), version: 1 },
          devices: new Map(),
          families: new Map(),
        });
      });
    },
    async get(userId) {
      return structuredClone(partitions.rows.get(userId)?.user);
    },
    setOpaqueRecord(userId, expectedVersion, record) {
      const opaqueRecord = new Uint8Array(record);
      return partitions.write(userId, () => {
        const { user } = partitions.live(userId);
        if (user.version !== expectedVersion) throw new ConflictError();
        user.opaqueRecord = opaqueRecord;
        user.version += 1;
      });
    },
    markDeleted(userId, at) {
      return partitions.write(userId, () => {
        assertTime(at);
        const partition = partitions.rows.get(userId);
        if (!partition) throw new NotFoundError();
        partition.user.deletedAt ??= at;
      });
    },
  };
}
