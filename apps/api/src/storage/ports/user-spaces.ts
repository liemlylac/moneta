import type { SpaceId, UserId } from '../keys.js';

// A discovery index fed by the outbox, never proof of membership.
export interface UserSpaces {
  // Both are idempotent, so the outbox can replay them.
  add(userId: UserId, spaceId: SpaceId): Promise<void>;
  remove(userId: UserId, spaceId: SpaceId): Promise<void>;
  // Space IDs in ascending order; `after` is the last ID of the previous page.
  list(userId: UserId, after: SpaceId | undefined, limit: number): Promise<SpaceId[]>;
}
