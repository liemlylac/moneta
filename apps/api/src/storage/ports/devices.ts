import type { DeviceId, UserId } from '../keys.js';

export type NewDevice = { deviceId: DeviceId; publicKey: Uint8Array; certificate: Uint8Array };

// Times are Unix timestamps in milliseconds.
export type Device = NewDevice & { revokedAt?: number; lastActiveAt?: number };

export type FamilyId = string;

export type RotateResult = 'rotated' | 'reuse_detected' | 'revoked';

// A deleted account takes no new device or family. Its families are disabled, not revoked,
// while deletedAt is set, because the deletion can be cancelled.
export interface Devices {
  // A device ID or public key is never registered twice for one user, even after revocation.
  register(userId: UserId, device: NewDevice): Promise<void>;
  list(userId: UserId): Promise<Device[]>;
  get(userId: UserId, deviceId: DeviceId): Promise<Device | undefined>;
  // Also revokes the device's families and appends one device_revoked outbox entry, all or nothing.
  revoke(userId: UserId, deviceId: DeviceId, at: number): Promise<void>;
  // False for an unregistered device, so it is not by itself proof of access.
  isRevoked(userId: UserId, deviceId: DeviceId): Promise<boolean>;
  createFamily(userId: UserId, deviceId: DeviceId, tokenHash: Uint8Array): Promise<FamilyId>;
  // Any hash but the current one revokes the family, so validate the DPoP key before calling.
  // No old hashes are kept: draw every token from at least 32 random bytes.
  rotate(
    userId: UserId,
    familyId: FamilyId,
    presentedHash: Uint8Array,
    newHash: Uint8Array,
  ): Promise<RotateResult>;
  // Sets the device's lastActiveAt, which never moves back.
  // Ignored once the family is revoked or the account is deleted.
  touch(userId: UserId, familyId: FamilyId, at: number): Promise<void>;
}
