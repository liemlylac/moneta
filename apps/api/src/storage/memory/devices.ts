import { AlreadyExistsError, ConflictError, NotFoundError } from '../errors.js';
import type { DeviceId, UserId } from '../keys.js';
import type { Device, Devices, FamilyId, NewDevice, RegisterResult } from '../ports/devices.js';
import type { KeyRotation } from '../ports/keys.js';
import type { OutboxEvent, OutboxPartition } from '../ports/outbox.js';
import { assertTime, type Family, type UserPartition, type UserPartitions } from './users.js';

type Stage = (partition: OutboxPartition, events: readonly OutboxEvent[]) => Promise<() => void>;

const isActive = (device: Device) =>
  device.revokedAt === undefined && device.deactivatedAt === undefined;
const isExpired = (family: Family, at: number) =>
  family.endsAt !== undefined && at >= family.endsAt;
export const same = (left: Uint8Array | undefined, right: Uint8Array) =>
  left !== undefined && Buffer.from(left).equals(right);
function revokeWhere(
  { families }: UserPartition,
  matches: (family: Family, id: FamilyId) => boolean,
): void {
  for (const [id, family] of families) if (matches(family, id)) family.revoked = true;
}

// Runs inside a partition write. assertKeys runs after the session check and before the duplicate
// and cap answers. A refusal or a throw changes nothing.
export function registerInPartition(
  { devices, families }: UserPartition,
  device: NewDevice,
  cap: number,
  session: { familyId: FamilyId; at: number } | undefined,
  assertKeys: () => void,
): RegisterResult {
  const { deviceId } = device;
  if (!Number.isSafeInteger(cap) || cap < 1) throw new RangeError('cap must be positive');
  let family: Family | undefined;
  if (session) {
    assertTime(session.at);
    family = families.get(session.familyId);
    const otherDevice = family?.deviceId !== undefined && family.deviceId !== deviceId;
    const ended =
      !family ||
      family.revoked ||
      isExpired(family, session.at) ||
      (family.issuedAt !== undefined && session.at < family.issuedAt) ||
      (family.absoluteEndsAt !== undefined && session.at >= family.absoluteEndsAt) ||
      (family.idleEndsAt !== undefined && session.at >= family.idleEndsAt);
    if (ended || otherDevice || !same(family?.jkt, device.jkt)) throw new NotFoundError();
  }
  assertKeys();
  const existing = devices.get(deviceId);
  if (existing) {
    const identical =
      same(existing.publicKey, device.publicKey) &&
      same(existing.certificate, device.certificate) &&
      same(existing.jkt, device.jkt);
    if (!identical || !isActive(existing)) throw new AlreadyExistsError();
  } else {
    const all = [...devices.values()];
    const keyTaken = all.some(
      (other) => same(other.publicKey, device.publicKey) || same(other.jkt, device.jkt),
    );
    if (keyTaken) throw new AlreadyExistsError();
    const active = all.filter(isActive);
    if (active.length >= cap) {
      return { status: 'device_limit_reached', devices: structuredClone(active) };
    }
    devices.set(deviceId, device);
  }
  if (family && session) {
    family.deviceId = deviceId;
    delete family.endsAt;
    if (family.issuedAt !== undefined && session.at > (family.lastActivityAt ?? 0)) {
      family.lastActivityAt = session.at;
      if (family.idleLifetimeMs !== undefined) {
        family.idleEndsAt = session.at + family.idleLifetimeMs;
      }
    }
  }
  return { status: 'registered' };
}

// conflict, changing nothing, unless the certificates name each active device exactly once.
export function replaceCertificates(
  { devices }: UserPartition,
  certificates: KeyRotation['certificates'],
): void {
  const active = [...devices.values()].filter(isActive);
  const replacements = new Map(
    certificates.map(({ deviceId, certificate }) => [deviceId, certificate]),
  );
  const exact =
    certificates.length === active.length &&
    active.every(({ deviceId }) => replacements.has(deviceId));
  if (!exact) throw new ConflictError();
  for (const device of active) {
    device.certificate = new Uint8Array(replacements.get(device.deviceId) as Uint8Array);
  }
}

export function createMemoryDevices(partitions: UserPartitions, stageOutbox: Stage): Devices {
  function find(userId: UserId, deviceId: DeviceId) {
    const partition = partitions.rows.get(userId);
    const device = partition?.devices.get(deviceId);
    if (!partition || !device) throw new NotFoundError();
    return { partition, device };
  }
  // Runs inside the partition write, so the state and the entry appear together.
  async function withdraw(
    userId: UserId,
    partition: UserPartition,
    { deviceId, jkt }: Device,
    kind: 'device_revoked' | 'device_deactivated',
    change: () => void,
  ) {
    const publishOutbox = await stageOutbox({ kind: 'user', key: userId }, [
      { kind, payload: { deviceId } },
    ]);
    change();
    revokeWhere(partition, (family) => same(family.jkt, jkt));
    publishOutbox();
  }
  return {
    register(userId, { deviceId, publicKey, certificate, jkt }, cap, from, umkPub) {
      const device = {
        deviceId,
        publicKey: new Uint8Array(publicKey),
        certificate: new Uint8Array(certificate),
        jkt: new Uint8Array(jkt),
      };
      const session = from && { ...from };
      const verifiedUnder = umkPub && new Uint8Array(umkPub);
      return partitions.write(userId, () => {
        const partition = partitions.live(userId);
        return registerInPartition(partition, device, cap, session, () => {
          const current = partition.keys?.umkPub;
          const stale = verifiedUnder ? !same(current, verifiedUnder) : current !== undefined;
          if (stale) throw new ConflictError();
        });
      });
    },
    async list(userId) {
      return structuredClone([...(partitions.rows.get(userId)?.devices.values() ?? [])]);
    },
    async get(userId, deviceId) {
      return structuredClone(partitions.rows.get(userId)?.devices.get(deviceId));
    },
    revoke(userId, deviceId, revocation, at) {
      const signed = new Uint8Array(revocation);
      return partitions.write(userId, async () => {
        assertTime(at);
        const { partition, device } = find(userId, deviceId);
        if (device.revokedAt !== undefined) {
          if (!same(device.revocation, signed)) throw new ConflictError();
          return;
        }
        await withdraw(userId, partition, device, 'device_revoked', () => {
          device.revokedAt = at;
          device.revocation = signed;
        });
      });
    },
    deactivate(userId, deviceId, at) {
      return partitions.write(userId, async () => {
        assertTime(at);
        const { partition, device } = find(userId, deviceId);
        if (!isActive(device)) return;
        await withdraw(userId, partition, device, 'device_deactivated', () => {
          device.deactivatedAt = at;
        });
      });
    },
    async isRevoked(userId, deviceId) {
      return partitions.rows.get(userId)?.devices.get(deviceId)?.revokedAt !== undefined;
    },
    createFamily(userId, { jkt, deviceId, endsAt, lifetime, credentialVersion }, tokenHash) {
      const key = new Uint8Array(jkt);
      const hash = new Uint8Array(tokenHash);
      return partitions.write(userId, () => {
        const partition = partitions.live(userId);
        if (credentialVersion !== undefined && partition.user.version !== credentialVersion) {
          throw new ConflictError();
        }
        if (lifetime) {
          assertTime(lifetime.issuedAt);
          if (lifetime.idleLifetimeMs !== undefined) assertTime(lifetime.idleLifetimeMs);
          if (lifetime.absoluteEndsAt !== undefined) assertTime(lifetime.absoluteEndsAt);
          if (
            lifetime.absoluteEndsAt !== undefined &&
            lifetime.absoluteEndsAt <= lifetime.issuedAt
          ) {
            throw new RangeError('absoluteEndsAt must follow issuedAt');
          }
          if (lifetime.idleLifetimeMs !== undefined && lifetime.idleLifetimeMs < 1) {
            throw new RangeError('idleLifetimeMs must be positive');
          }
          if (endsAt !== undefined && endsAt <= lifetime.issuedAt) {
            throw new RangeError('endsAt must follow issuedAt');
          }
        }
        if (deviceId === undefined) {
          assertTime(endsAt);
          const withdrawn = [...partition.devices.values()].some(
            (device) => !isActive(device) && same(device.jkt, key),
          );
          if (withdrawn) throw new NotFoundError();
        } else {
          const device = partition.devices.get(deviceId);
          if (!device || !isActive(device) || !same(device.jkt, key)) throw new NotFoundError();
        }
        const familyId = String(partition.families.size + 1);
        partition.families.set(familyId, {
          jkt: key,
          ...(deviceId === undefined ? { endsAt } : { deviceId }),
          ...(lifetime && {
            issuedAt: lifetime.issuedAt,
            lastActivityAt: lifetime.issuedAt,
            ...(lifetime.absoluteEndsAt !== undefined && {
              absoluteEndsAt: lifetime.absoluteEndsAt,
            }),
            ...(lifetime.idleLifetimeMs !== undefined && {
              idleLifetimeMs: lifetime.idleLifetimeMs,
              idleEndsAt: lifetime.issuedAt + lifetime.idleLifetimeMs,
            }),
          }),
          tokenHash: hash,
          revoked: false,
        });
        return familyId;
      });
    },
    async getFamily(userId, familyId, at) {
      assertTime(at);
      const partition = partitions.rows.get(userId);
      const family = partition?.families.get(familyId);
      if (!partition || !family) return undefined;
      const device = family.deviceId ? partition.devices.get(family.deviceId) : undefined;
      const absoluteEndsAt = family.absoluteEndsAt;
      const live =
        !family.revoked &&
        partition.user.deletedAt === undefined &&
        (family.issuedAt === undefined || at >= family.issuedAt) &&
        (family.endsAt === undefined || at < family.endsAt) &&
        (absoluteEndsAt === undefined || at < absoluteEndsAt) &&
        (family.idleEndsAt === undefined || at < family.idleEndsAt) &&
        (!family.deviceId || (!!device && isActive(device)));
      return structuredClone({
        familyId,
        jkt: family.jkt,
        ...(family.deviceId && { deviceId: family.deviceId }),
        ...(family.endsAt !== undefined && { provisionalEndsAt: family.endsAt }),
        ...(absoluteEndsAt !== undefined && { absoluteEndsAt }),
        ...(family.idleEndsAt !== undefined && { idleEndsAt: family.idleEndsAt }),
        ...(family.issuedAt !== undefined && { issuedAt: family.issuedAt }),
        ...(family.lastActivityAt !== undefined && { lastActivityAt: family.lastActivityAt }),
        revoked: family.revoked,
        ...(device && { device }),
        live,
      });
    },
    revokeFamily(userId, familyId) {
      return partitions.write(userId, () => {
        const family = partitions.rows.get(userId)?.families.get(familyId);
        if (!family) throw new NotFoundError();
        family.revoked = true;
      });
    },
    revokeFamilies(userId, except) {
      return partitions.write(userId, () => {
        const partition = partitions.rows.get(userId);
        if (!partition) throw new NotFoundError();
        revokeWhere(partition, (_, id) => id !== except);
      });
    },
    rotate(userId, familyId, { jkt, presentedHash, newHash, at }) {
      const key = new Uint8Array(jkt);
      const presented = Buffer.from(presentedHash);
      const next = new Uint8Array(newHash);
      return partitions.write(userId, () => {
        assertTime(at);
        const partition = partitions.rows.get(userId);
        const family = partition?.families.get(familyId);
        if (!partition || !family || !same(family.jkt, key)) throw new NotFoundError();
        const ended =
          family.revoked ||
          isExpired(family, at) ||
          (family.issuedAt !== undefined && at < family.issuedAt) ||
          (family.absoluteEndsAt !== undefined && at >= family.absoluteEndsAt) ||
          (family.idleEndsAt !== undefined && at >= family.idleEndsAt);
        if (ended || partition.user.deletedAt !== undefined) return 'revoked';
        if (!presented.equals(family.tokenHash)) {
          family.revoked = true;
          return 'reuse_detected';
        }
        // An unchanged hash would keep the presented token valid.
        if (presented.equals(next)) throw new RangeError('newHash must differ');
        family.tokenHash = next;
        if (family.issuedAt !== undefined && at > (family.lastActivityAt ?? 0)) {
          family.lastActivityAt = at;
          if (family.idleLifetimeMs !== undefined) family.idleEndsAt = at + family.idleLifetimeMs;
        }
        return 'rotated';
      });
    },
    touch(userId, familyId, at) {
      return partitions.write(userId, () => {
        assertTime(at);
        const partition = partitions.rows.get(userId);
        const family = partition?.families.get(familyId);
        if (!partition || !family) throw new NotFoundError();
        const device = family.deviceId && partition.devices.get(family.deviceId);
        if (
          !device ||
          family.revoked ||
          partition.user.deletedAt !== undefined ||
          (family.issuedAt !== undefined && at < family.issuedAt) ||
          (family.absoluteEndsAt !== undefined && at >= family.absoluteEndsAt) ||
          (family.idleEndsAt !== undefined && at >= family.idleEndsAt)
        )
          return;
        device.lastActiveAt = Math.max(device.lastActiveAt ?? 0, at);
        if (family.issuedAt !== undefined && at > (family.lastActivityAt ?? 0)) {
          family.lastActivityAt = at;
          if (family.idleLifetimeMs !== undefined) family.idleEndsAt = at + family.idleLifetimeMs;
        }
      });
    },
  };
}
