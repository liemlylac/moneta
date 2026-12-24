import type { InboxItem } from '@moneta/protocol';
import type { DeviceId, UserId } from '../keys.js';
import type { FamilyId } from './devices.js';

// ephPubNew names the link offer of a new device.
export type Mailbox =
  { deviceId: DeviceId; ephPubNew?: never } | { ephPubNew: Uint8Array; deviceId?: never };

// A session without a device is provisional.
export type InboxSession = { familyId: FamilyId; deviceId?: DeviceId };

export type NewInboxMessage = {
  type: InboxItem['type'];
  fromDeviceId?: DeviceId;
  ciphertext: Uint8Array;
};
export type InboxMessage = NewInboxMessage & { messageId: string };

// Times are Unix timestamps in milliseconds. A message is expired from expiresAt on.
export type SendOptions = { cap: number; now: number; expiresAt: number };

export type SendResult = { status: 'sent'; messageId: string } | { status: 'inbox_full' };

// The caller checks that the recipient device exists and that the sender may use the address.
export interface Inbox {
  // cap counts the unexpired messages of the mailbox. The first send to an ephPubNew creates the
  // offer, which expires with that message; an expired or ended offer is not_found.
  sendToInbox(
    userId: UserId,
    mailbox: Mailbox,
    message: NewInboxMessage,
    options: SendOptions,
  ): Promise<SendResult>;
  // Unexpired messages in enqueue order. A device mailbox is not_found for any other device.
  // An offer is claimed by the first provisional session to list it and is not_found for every
  // other session, and once it has ended or expired. A missing offer lists as empty.
  listInbox(
    userId: UserId,
    mailbox: Mailbox,
    session: InboxSession,
    now: number,
    limit: number,
  ): Promise<InboxMessage[]>;
  // Deletes only the named messages of the mailbox. Never claims: an offer is not_found for all
  // but its claiming session.
  ackInbox(
    userId: UserId,
    mailbox: Mailbox,
    session: InboxSession,
    messageIds: readonly string[],
    now: number,
  ): Promise<void>;
  // Call when a session ends: ends the offers it claimed and drops their messages.
  endOffers(userId: UserId, session: InboxSession): Promise<void>;
  // Removes expired messages and offers. A removed offer is missing again, ended ones included.
  purgeInbox(userId: UserId, now: number): Promise<void>;
}
