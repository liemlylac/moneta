import { Role } from '@moneta/schema';
import { z } from 'zod';
import { serverName, userId, type SpaceId } from '../keys.js';
import type { OutboxEvent } from '../ports/outbox.js';
import type { Space, SpaceMember, Spaces } from '../ports/spaces.js';

const memberKey = ({ userId, serverName }: SpaceMember) => `${userId}:${serverName}`;

const member = z
  .strictObject({ userId: z.string(), serverName: z.string(), role: Role })
  .transform((value): SpaceMember => ({
    userId: userId(value.userId),
    serverName: serverName(value.serverName),
    role: value.role,
  }));

export const transitionSchema = z.strictObject({
  epoch: z.int().min(0),
  members: z
    .array(member)
    .min(1)
    .refine((members) => new Set(members.map(memberKey)).size === members.length),
});

export function acceptsEpoch(space: Space | undefined, epoch: number): boolean {
  if (!space) return epoch === 0;
  if (space.epoch === undefined) return false;
  // A second genesis is refused, unlike a competitor at any later epoch.
  return epoch === space.epoch + 1 || (epoch === space.epoch && epoch > 0);
}

// One event per added, removed or changed member; a null role means removed.
export function memberEvents(
  before: readonly SpaceMember[],
  after: readonly SpaceMember[],
): OutboxEvent[] {
  const previous = new Map(before.map((entry) => [memberKey(entry), entry]));
  const event = ({ userId, serverName }: SpaceMember, role: SpaceMember['role'] | null) => ({
    kind: 'space_member',
    payload: { userId, serverName, role },
  });
  const events: OutboxEvent[] = [];
  for (const entry of after) {
    if (previous.get(memberKey(entry))?.role !== entry.role) events.push(event(entry, entry.role));
    previous.delete(memberKey(entry));
  }
  for (const entry of previous.values()) events.push(event(entry, null));
  return events;
}

export function createMemorySpaces(states: ReadonlyMap<SpaceId, Space>): Spaces {
  return {
    async get(spaceId) {
      return structuredClone(states.get(spaceId));
    },
  };
}
