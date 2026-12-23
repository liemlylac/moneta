import { AlreadyExistsError, NotFoundError } from '../errors.js';
import type { Devices } from '../ports/devices.js';
import type { OutboxEvent, OutboxPartition } from '../ports/outbox.js';
import { assertTime, type UserPartitions } from './users.js';

type Stage = (partition: OutboxPartition, events: readonly OutboxEvent[]) => Promise<() => void>;

export function createMemoryDevices(partitions: UserPartitions, stageOutbox: Stage): Devices {
  let families = 0;
  return {
    register(userId, { deviceId, publicKey, certificate }) {
      const device = {
        deviceId,
        publicKey: new Uint8Array(publicKey),
        certificate: new Uint8Array(certificate),
      };
      return partitions.write(userId, () => {
        const { devices } = partitions.live(userId);
        const taken = [...devices.values()].some((other) =>
          Buffer.from(other.publicKey).equals(device.publicKey),
        );
        if (taken || devices.has(deviceId)) throw new AlreadyExistsError();
        devices.set(deviceId, device);
      });
    },
    async list(userId) {
      return structuredClone([...(partitions.rows.get(userId)?.devices.values() ?? [])]);
    },
    async get(userId, deviceId) {
      return structuredClone(partitions.rows.get(userId)?.devices.get(deviceId));
    },
    revoke(userId, deviceId, at) {
      return partitions.write(userId, async () => {
        assertTime(at);
        const partition = partitions.rows.get(userId);
        const device = partition?.devices.get(deviceId);
        if (!partition || !device) throw new NotFoundError();
        if (device.revokedAt !== undefined) return;
        const publishOutbox = await stageOutbox({ kind: 'user', key: userId }, [
          { kind: 'device_revoked', payload: { deviceId } },
        ]);
        device.revokedAt = at;
        for (const family of partition.families.values()) {
          if (family.deviceId === deviceId) family.revoked = true;
        }
        publishOutbox();
      });
    },
    async isRevoked(userId, deviceId) {
      return partitions.rows.get(userId)?.devices.get(deviceId)?.revokedAt !== undefined;
    },
    createFamily(userId, deviceId, tokenHash) {
      const hash = new Uint8Array(tokenHash);
      return partitions.write(userId, () => {
        const partition = partitions.live(userId);
        const device = partition.devices.get(deviceId);
        if (!device || device.revokedAt !== undefined) throw new NotFoundError();
        const familyId = String(++families);
        partition.families.set(familyId, { deviceId, tokenHash: hash, revoked: false });
        return familyId;
      });
    },
    rotate(userId, familyId, presentedHash, newHash) {
      const presented = Buffer.from(presentedHash);
      const next = new Uint8Array(newHash);
      return partitions.write(userId, () => {
        const partition = partitions.rows.get(userId);
        const family = partition?.families.get(familyId);
        if (!partition || !family) throw new NotFoundError();
        if (family.revoked || partition.user.deletedAt !== undefined) return 'revoked';
        if (!presented.equals(family.tokenHash)) {
          family.revoked = true;
          return 'reuse_detected';
        }
        // An unchanged hash would keep the presented token valid.
        if (presented.equals(next)) throw new RangeError('newHash must differ');
        family.tokenHash = next;
        return 'rotated';
      });
    },
    touch(userId, familyId, at) {
      return partitions.write(userId, () => {
        assertTime(at);
        const partition = partitions.rows.get(userId);
        const family = partition?.families.get(familyId);
        const device = family && partition?.devices.get(family.deviceId);
        if (!device) throw new NotFoundError();
        if (family.revoked || partition?.user.deletedAt !== undefined) return;
        device.lastActiveAt = Math.max(device.lastActiveAt ?? 0, at);
      });
    },
  };
}
