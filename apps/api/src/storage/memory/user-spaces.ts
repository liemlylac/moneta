import type { SpaceId, UserId } from '../keys.js';
import type { UserSpaces } from '../ports/user-spaces.js';

export function createMemoryUserSpaces(): UserSpaces {
  const rows = new Map<UserId, Set<SpaceId>>();
  return {
    async add(userId, spaceId) {
      const spaces = rows.get(userId) ?? new Set<SpaceId>();
      rows.set(userId, spaces.add(spaceId));
    },
    async remove(userId, spaceId) {
      rows.get(userId)?.delete(spaceId);
    },
    async list(userId, after, limit) {
      if (!Number.isSafeInteger(limit) || limit < 0) {
        throw new RangeError('limit must be a non-negative integer');
      }
      return [...(rows.get(userId) ?? [])]
        .filter((spaceId) => after === undefined || spaceId > after)
        .sort()
        .slice(0, limit);
    },
  };
}
