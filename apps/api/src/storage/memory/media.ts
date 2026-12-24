import { AlreadyExistsError, NotFoundError } from '../errors.js';
import type { ObjectId, UserId } from '../keys.js';
import type { Media, MediaLimits, MediaObject } from '../ports/media.js';
import { assertTime } from './users.js';

type Row = { object: MediaObject; removed: boolean };

function assertAtLeast(name: string, value: number, min: number): void {
  if (!Number.isSafeInteger(value) || value < min) {
    throw new RangeError(`${name} must be an integer of at least ${String(min)}`);
  }
}

function assertLimits({ maxStorageBytes, maxPendingUploads, periods }: MediaLimits): void {
  if (maxStorageBytes !== null) assertAtLeast('maxStorageBytes', maxStorageBytes, 0);
  assertAtLeast('maxPendingUploads', maxPendingUploads, 0);
  for (const { periodMs, maxBytes } of periods) {
    assertAtLeast('periodMs', periodMs, 1);
    assertAtLeast('maxBytes', maxBytes, 0);
  }
}

const totalSize = (rows: Row[]) => rows.reduce((sum, { object }) => sum + object.size, 0);

function fits(rows: Row[], size: number, createdAt: number, limits: MediaLimits): boolean {
  const { maxStorageBytes, maxPendingUploads, periods } = limits;
  const stored = rows.filter((row) => !row.removed);
  const pending = stored.filter((row) => row.object.completedAt === undefined);
  if (pending.length >= maxPendingUploads) return false;
  if (maxStorageBytes !== null && totalSize(stored) + size > maxStorageBytes) return false;
  return periods.every(({ periodMs, maxBytes }) => {
    const recent = rows.filter((row) => row.object.createdAt > createdAt - periodMs);
    return totalSize(recent) + size <= maxBytes;
  });
}

// No operation awaits between its read and its write, so each one is atomic.
// Removed rows stay: period limits still count them.
export function createMemoryMedia(): Media {
  const partitions = new Map<UserId, Map<ObjectId, Row>>();
  function storedRow(userId: UserId, objectId: ObjectId): Row {
    const row = partitions.get(userId)?.get(objectId);
    if (!row || row.removed) throw new NotFoundError();
    return row;
  }
  return {
    async reserve(userId, { objectId, size, createdAt }, limits) {
      assertAtLeast('size', size, 1);
      assertTime(createdAt);
      assertLimits(limits);
      const rows = partitions.get(userId) ?? new Map<ObjectId, Row>();
      if (rows.has(objectId)) throw new AlreadyExistsError();
      if (!fits([...rows.values()], size, createdAt, limits)) return { status: 'quota_exceeded' };
      const object = { objectId, uploader: userId, size, createdAt };
      partitions.set(userId, rows.set(objectId, { object, removed: false }));
      return { status: 'reserved' };
    },
    async complete(userId, objectId, { completedAt, olderThan }) {
      assertTime(completedAt);
      assertTime(olderThan);
      const { object } = storedRow(userId, objectId);
      if (object.completedAt !== undefined) return;
      if (object.createdAt < olderThan) throw new NotFoundError();
      object.completedAt = completedAt;
    },
    async get(userId, objectId) {
      const row = partitions.get(userId)?.get(objectId);
      return row && !row.removed ? { ...row.object } : undefined;
    },
    async delete(userId, objectId) {
      storedRow(userId, objectId).removed = true;
    },
    async purgeExpired(userId, olderThan) {
      assertTime(olderThan);
      const expired = [...(partitions.get(userId)?.values() ?? [])].filter(
        ({ object, removed }) =>
          !removed && object.completedAt === undefined && object.createdAt < olderThan,
      );
      return expired.map((row) => {
        row.removed = true;
        return row.object.objectId;
      });
    },
  };
}
