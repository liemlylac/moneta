import type { UserId } from '../keys.js';

export type PairId = string;
export type ChargeId = string;

// opaqueRecord is the escrow registration, never the login record of Users.
export type NewEscrowPair = { opaqueRecord: Uint8Array; pepper: Uint8Array };
export type EscrowPair = NewEscrowPair & { pairId: PairId };

// pending is in creation order, oldest first.
export type Escrow = { active?: EscrowPair; pending: EscrowPair[]; attempts: number };

export type ChargeResult =
  { status: 'charged'; chargeId: ChargeId } | { status: 'locked' } | { status: 'no_pair' };

export interface Keys {
  // keepPairId survives when the oldest pending pair is dropped to make room.
  putPendingEscrow(userId: UserId, pair: NewEscrowPair, keepPairId?: PairId): Promise<PairId>;
  // Deletes every older pair and resets the counter. The active id is a no-op, an unknown one
  // a conflict.
  confirmPendingEscrow(userId: UserId, pairId: PairId): Promise<void>;
  getEscrow(userId: UserId): Promise<Escrow>;
  // The counter and its charges stay.
  deleteEscrow(userId: UserId): Promise<void>;
  // Call when a check starts, before answering it. With `max` attempts used it deletes every
  // pair, sets the counter to max - 1 and returns locked. With no pair it charges nothing.
  chargeAttempt(userId: UserId, max: number): Promise<ChargeResult>;
  // Takes back that charge once, unless the counter was reset or locked since.
  refundAttempt(userId: UserId, chargeId: ChargeId): Promise<void>;
  resetAttempts(userId: UserId): Promise<void>;
}
