import type { EmailHash, UserId } from '../keys.js';

// The length of opaqueRecord is checked at the HTTP boundary, not here.
// An SSO account has no opaqueRecord.
export type NewUser = { userId: UserId; emailHash: EmailHash; opaqueRecord?: Uint8Array };

// deletedAt is a Unix timestamp in milliseconds. A deleted account keeps its userId taken.
export type User = NewUser & { version: number; deletedAt?: number };

export interface Users {
  create(user: NewUser): Promise<void>;
  get(userId: UserId): Promise<User | undefined>;
  // Compare-and-set on User.version; a deleted account is not_found.
  setOpaqueRecord(userId: UserId, expectedVersion: number, record: Uint8Array): Promise<void>;
  // Idempotent: the first deletion time wins.
  markDeleted(userId: UserId, at: number): Promise<void>;
}
