import type { Role } from '@moneta/schema';
import type { z } from 'zod';
import type { ServerName, SpaceId, UserId } from '../keys.js';

export type SpaceKind = 'ledger' | 'personal' | 'chat';

export type SpaceMember = {
  userId: UserId;
  serverName: ServerName;
  role: z.infer<typeof Role>;
};

export type SpaceTransition = { epoch: number; members: readonly SpaceMember[] };

export type Space = {
  revision: number;
  // Absent until a genesis transition is applied.
  epoch?: number;
  kind: SpaceKind;
  parentSpaceId?: SpaceId;
  members: readonly SpaceMember[];
};

// Where a test can make Records.commit fail.
export type CommitStep = 'seq_allocated' | 'items_stored' | 'transition_applied' | 'before_outbox';

// Epoch and members are written only through Records.commit.
export interface Spaces {
  get(spaceId: SpaceId): Promise<Space | undefined>;
}
