import type { DeviceId, UserId } from '../keys.js';

// jkt is the RFC 7638 thumbprint of the certified key (publicKey), computed by the caller.
export type NewDevice = {
  deviceId: DeviceId;
  publicKey: Uint8Array;
  certificate: Uint8Array;
  jkt: Uint8Array;
};

// Times are Unix timestamps in milliseconds.
export type Device = NewDevice & {
  revokedAt?: number;
  revocation?: Uint8Array;
  deactivatedAt?: number;
  lastActiveAt?: number;
};

// Unique within one user only.
export type FamilyId = string;

// jkt is the thumbprint of the DPoP key. A family without a device is provisional and ends at endsAt.
export type NewFamily = { jkt: Uint8Array } & (
  { deviceId: DeviceId; endsAt?: never } | { deviceId?: never; endsAt: number }
) & {
    lifetime?: { issuedAt: number; idleLifetimeMs?: number; absoluteEndsAt?: number };
    credentialVersion?: number;
  };

export type SessionFamily = {
  familyId: FamilyId;
  jkt: Uint8Array;
  deviceId?: DeviceId;
  provisionalEndsAt?: number;
  absoluteEndsAt?: number;
  idleEndsAt?: number;
  issuedAt?: number;
  lastActivityAt?: number;
  revoked: boolean;
  device?: Device;
  live: boolean;
};

export type RotateAttempt = {
  jkt: Uint8Array;
  presentedHash: Uint8Array;
  newHash: Uint8Array;
  at: number;
};

export type RegisterResult =
  { status: 'registered' } | { status: 'device_limit_reached'; devices: Device[] };

export type RotateResult = 'rotated' | 'reuse_detected' | 'revoked';

// A deleted account takes no new device or family. Its families are disabled, not revoked,
// while deletedAt is set, because the deletion can be cancelled.
export interface Devices {
  // A device ID, public key or jkt is never registered twice for one user, even after revocation
  // or deactivation. Repeating an active device identically succeeds.
  // The caller validates cap (the active devices allowed), the protocol maximum included.
  // `from` turns a provisional family into the device's; it must be live, bound to the device's jkt
  // and not another device's, or it is not_found.
  // `umkPub` is the key the caller verified the certificate under: conflict unless it is the current
  // one, so it is required once keys are published.
  register(
    userId: UserId,
    device: NewDevice,
    cap: number,
    from?: { familyId: FamilyId; at: number },
    umkPub?: Uint8Array,
  ): Promise<RegisterResult>;
  list(userId: UserId): Promise<Device[]>;
  get(userId: UserId, deviceId: DeviceId): Promise<Device | undefined>;
  // Also revokes every family with the device's jkt, provisional ones too, and appends one
  // device_revoked outbox entry, all or nothing.
  // Repeating the same revocation is a no-op; different bytes are a conflict.
  revoke(userId: UserId, deviceId: DeviceId, revocation: Uint8Array, at: number): Promise<void>;
  // Like revoke, with a device_deactivated entry. No-op on a device that is no longer active.
  deactivate(userId: UserId, deviceId: DeviceId, at: number): Promise<void>;
  // False for an unregistered or only deactivated device, so it is not by itself proof of access.
  isRevoked(userId: UserId, deviceId: DeviceId): Promise<boolean>;
  // not_found for a withdrawn device's jkt, or a device family with another jkt than the device's.
  createFamily(userId: UserId, family: NewFamily, tokenHash: Uint8Array): Promise<FamilyId>;
  getFamily(userId: UserId, familyId: FamilyId, at: number): Promise<SessionFamily | undefined>;
  revokeFamily(userId: UserId, familyId: FamilyId): Promise<void>;
  // Revokes every family of the user but `except`.
  revokeFamilies(userId: UserId, except?: FamilyId): Promise<void>;
  // Another jkt is not_found and changes nothing. A provisional family is revoked from endsAt on.
  // With the right jkt, any hash but the current one revokes the family.
  // No old hashes are kept: draw every token from at least 32 random bytes.
  rotate(userId: UserId, familyId: FamilyId, attempt: RotateAttempt): Promise<RotateResult>;
  // Sets the device's lastActiveAt, which never moves back.
  // Ignored once the family is revoked, while it is provisional or the account is deleted.
  touch(userId: UserId, familyId: FamilyId, at: number): Promise<void>;
}
