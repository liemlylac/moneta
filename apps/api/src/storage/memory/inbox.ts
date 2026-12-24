import { uuidv7 } from '@moneta/schema';
import { NotFoundError } from '../errors.js';
import type { DeviceId, UserId } from '../keys.js';
import type { Inbox, InboxMessage, InboxSession, Mailbox } from '../ports/inbox.js';
import { assertTime } from './users.js';

type Stored = { message: InboxMessage; expiresAt: number };
type Box = { messages: Stored[] };
type Offer = Box & { expiresAt: number; ended: boolean; claimedBy?: string };
type Partition = { devices: Map<DeviceId, Box>; offers: Map<string, Offer> };

const offerKey = (ephPubNew: Uint8Array) => Buffer.from(ephPubNew).toString('base64url');
const isLive = (expiresAt: number, now: number) => now < expiresAt;
const isOpen = (offer: Offer, now: number) => !offer.ended && isLive(offer.expiresAt, now);

function assertPositive(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`${name} must be positive`);
}

// No operation awaits between its read and its write, so each one is atomic.
export function createMemoryInbox(): Inbox {
  const partitions = new Map<UserId, Partition>();
  function partitionOf(userId: UserId): Partition {
    const partition = partitions.get(userId) ?? { devices: new Map(), offers: new Map() };
    partitions.set(userId, partition);
    return partition;
  }
  // The box the session may read, undefined when there is none yet.
  function boxFor(
    userId: UserId,
    mailbox: Mailbox,
    session: InboxSession,
    now: number,
  ): Box | Offer | undefined {
    const partition = partitions.get(userId);
    if (mailbox.ephPubNew === undefined) {
      if (session.deviceId !== mailbox.deviceId) throw new NotFoundError();
      return partition?.devices.get(mailbox.deviceId);
    }
    const offer = partition?.offers.get(offerKey(mailbox.ephPubNew));
    if (!offer) return undefined;
    const mayRead =
      offer.claimedBy === undefined
        ? session.deviceId === undefined
        : offer.claimedBy === session.familyId;
    if (!isOpen(offer, now) || !mayRead) throw new NotFoundError();
    return offer;
  }
  return {
    async sendToInbox(userId, mailbox, { type, fromDeviceId, ciphertext }, options) {
      const { cap, now, expiresAt } = options;
      assertPositive('cap', cap);
      assertTime(now);
      assertTime(expiresAt);
      if (!isLive(expiresAt, now)) throw new RangeError('expiresAt must be later than now');
      const partition = partitionOf(userId);
      let box: Box;
      if (mailbox.ephPubNew === undefined) {
        box = partition.devices.get(mailbox.deviceId) ?? { messages: [] };
        partition.devices.set(mailbox.deviceId, box);
      } else {
        const key = offerKey(mailbox.ephPubNew);
        const offer = partition.offers.get(key) ?? { messages: [], expiresAt, ended: false };
        if (!isOpen(offer, now)) throw new NotFoundError();
        partition.offers.set(key, offer);
        box = offer;
      }
      const unexpired = box.messages.filter((stored) => isLive(stored.expiresAt, now));
      if (unexpired.length >= cap) return { status: 'inbox_full' };
      const messageId = uuidv7();
      box.messages.push({
        message: {
          messageId,
          type,
          ...(fromDeviceId && { fromDeviceId }),
          ciphertext: new Uint8Array(ciphertext),
        },
        expiresAt,
      });
      return { status: 'sent', messageId };
    },
    async listInbox(userId, mailbox, session, now, limit) {
      assertTime(now);
      assertPositive('limit', limit);
      const box = boxFor(userId, mailbox, session, now);
      if (!box) return [];
      if ('ended' in box) box.claimedBy = session.familyId;
      return box.messages
        .filter((stored) => isLive(stored.expiresAt, now))
        .slice(0, limit)
        .map((stored) => structuredClone(stored.message));
    },
    async ackInbox(userId, mailbox, session, messageIds, now) {
      assertTime(now);
      const box = boxFor(userId, mailbox, session, now);
      const unclaimed = box && 'ended' in box && box.claimedBy === undefined;
      if (mailbox.ephPubNew !== undefined && (!box || unclaimed)) throw new NotFoundError();
      if (!box) return;
      const acked = new Set(messageIds);
      box.messages = box.messages.filter((stored) => !acked.has(stored.message.messageId));
    },
    async endOffers(userId, { familyId }) {
      for (const offer of partitions.get(userId)?.offers.values() ?? []) {
        if (offer.claimedBy !== familyId) continue;
        offer.ended = true;
        offer.messages = [];
      }
    },
    async purgeInbox(userId, now) {
      assertTime(now);
      const partition = partitions.get(userId);
      if (!partition) return;
      for (const [key, offer] of partition.offers) {
        if (!isLive(offer.expiresAt, now)) partition.offers.delete(key);
      }
      for (const box of [...partition.devices.values(), ...partition.offers.values()]) {
        box.messages = box.messages.filter((stored) => isLive(stored.expiresAt, now));
      }
    },
  };
}
