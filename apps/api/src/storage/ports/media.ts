import type { ObjectId, UserId } from '../keys.js';

// Times are Unix timestamps in milliseconds, sizes are bytes.
export type Reservation = { objectId: ObjectId; size: number; createdAt: number };
export type MediaObject = Reservation & { uploader: UserId; completedAt?: number };

export type MediaLimits = {
  maxStorageBytes: number | null;
  maxPendingUploads: number;
  periods: readonly { periodMs: number; maxBytes: number }[];
};

export type ReserveResult = { status: 'reserved' } | { status: 'quota_exceeded' };

// Keyed by the uploader. The object_id lookup is written before the reservation, and the caller
// checks that the session user is the uploader.
export interface Media {
  // Storage and pending limits count the objects not yet removed. A period counts every
  // reservation newer than createdAt - periodMs, removed ones included.
  reserve(userId: UserId, object: Reservation, limits: MediaLimits): Promise<ReserveResult>;
  // A first completion of an object created before olderThan is not_found, as is a removed object.
  // Repeating a completion succeeds and keeps the first completedAt.
  complete(
    userId: UserId,
    objectId: ObjectId,
    times: { completedAt: number; olderThan: number },
  ): Promise<void>;
  // Pending and completed objects; only a completed one is readable.
  get(userId: UserId, objectId: ObjectId): Promise<MediaObject | undefined>;
  // A missing or removed object is not_found.
  delete(userId: UserId, objectId: ObjectId): Promise<void>;
  // Removes the uploads created before olderThan and not completed; answers the ones it removed.
  purgeExpired(userId: UserId, olderThan: number): Promise<ObjectId[]>;
}
