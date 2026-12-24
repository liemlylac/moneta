import type { DeviceId, UserId } from '../keys.js';
import type { FamilyId, NewDevice, RegisterResult } from './devices.js';

// Keys, bindings, blobs and signed objects are opaque: the caller verifies them.
export type NewKeys = { umkPub: Uint8Array; uekBinding: Uint8Array; backupBlob: Uint8Array };

export type PublishedKeys = {
  umkPub: Uint8Array;
  uekBinding: Uint8Array;
  // Accepted rotations, oldest first.
  rotations: Uint8Array[];
  handleClaim?: Uint8Array;
};

// umkPub is the key being replaced. certificates name each active device exactly once.
export type KeyRotation = NewKeys & {
  newUmkPub: Uint8Array;
  rotation: Uint8Array;
  certificates: { deviceId: DeviceId; certificate: Uint8Array }[];
  handleClaim?: Uint8Array;
};

export type PairId = string;
export type ChargeId = string;

// opaqueRecord is the escrow registration, never the login record of Users.
export type NewEscrowPair = { opaqueRecord: Uint8Array; pepper: Uint8Array };
export type EscrowPair = NewEscrowPair & { pairId: PairId };

// pending is in creation order, oldest first.
export type Escrow = { active?: EscrowPair; pending: EscrowPair[]; attempts: number };

export type ChargeResult =
  { status: 'charged'; chargeId: ChargeId } | { status: 'locked' } | { status: 'no_pair' };

// A deleted account is not_found for every write of its published keys.
export interface Keys {
  // The first upload: keys and device are stored together or not at all. device, cap and from
  // follow Devices.register. Repeating it identically succeeds; anything else is a conflict once
  // keys are published.
  initialize(
    userId: UserId,
    keys: NewKeys,
    device: NewDevice,
    cap: number,
    from?: { familyId: FamilyId; at: number },
  ): Promise<RegisterResult>;
  getPublished(userId: UserId): Promise<PublishedKeys | undefined>;
  getBackup(userId: UserId): Promise<Uint8Array | undefined>;
  // conflict unless umkPub is the current key.
  putBackup(userId: UserId, umkPub: Uint8Array, backupBlob: Uint8Array): Promise<void>;
  // Replaces the keys, backup, handle claim and device certificates in one write; families stay.
  // conflict for a stale umkPub or another active device set. Repeating the last accepted
  // rotation is a no-op.
  rotate(userId: UserId, rotation: KeyRotation): Promise<void>;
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
