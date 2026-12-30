import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deviceId } from '../../../src/storage/keys.js';
import type {
  Inbox,
  InboxSession,
  Mailbox,
  NewInboxMessage,
} from '../../../src/storage/ports/inbox.js';
import type { StorageHandle } from '../../../src/storage/storage.js';
import { alice, bob, bytes, plain } from './users.js';

const uuid = (n: number) => deviceId(`00000000-0000-7000-8000-${String(n).padStart(12, '0')}`);
const phone = uuid(1);
const laptop = uuid(2);
const toPhone: Mailbox = { deviceId: phone };
const toOffer: Mailbox = { ephPubNew: bytes(7) };
const certified: InboxSession = { familyId: uuid(1), deviceId: phone };
const newDevice: InboxSession = { familyId: uuid(2) };
const intruder: InboxSession = { familyId: uuid(3) };
const message = (seed = 1): NewInboxMessage => ({
  type: 'link',
  ciphertext: bytes(seed, 64),
});
const options = { cap: 3, now: 1000, expiresAt: 5000 };

// Starts the calls in the given or the reverse order; results keep the given order.
function settle<T>(calls: (() => Promise<T>)[], reversed: boolean) {
  const started = (reversed ? [...calls].reverse() : calls).map((call) => call());
  return Promise.allSettled(reversed ? started.reverse() : started);
}
const notFound = { status: 'rejected', reason: { kind: 'not_found' } };
const done = { status: 'fulfilled' };
const orders = [false, true];

export function inboxSuite(factory: () => StorageHandle | Promise<StorageHandle>): void {
  describe('inbox', () => {
    let handle: StorageHandle;
    let inbox: Inbox;
    beforeEach(async () => {
      handle = await factory();
      inbox = handle.storage.inbox;
    });
    afterEach(() => handle.close());

    const send = (
      mailbox = toPhone,
      seed = 1,
      change: Partial<typeof options> = {},
      user = alice,
    ) => inbox.sendToInbox(user, mailbox, message(seed), { ...options, ...change });
    const list = (mailbox = toPhone, session = certified, now = 1000, user = alice) =>
      inbox.listInbox(user, mailbox, session, now, 25);
    const claim = (session = newDevice, now = 1000) => list(toOffer, session, now);
    const listed = async (...args: Parameters<typeof list>) =>
      (await list(...args)).map(({ ciphertext }) => plain(ciphertext));
    const sent = (...messages: number[]) => messages.map((seed) => plain(bytes(seed, 64)));
    const idOf = async (mailbox: Mailbox, seed: number) => {
      const result = await send(mailbox, seed);
      if (result.status !== 'sent') throw new Error(result.status);
      return result.messageId;
    };
    const ack = (ids: string[], mailbox = toPhone, session = certified, now = 1000) =>
      inbox.ackInbox(alice, mailbox, session, ids, now);

    it('lists a device mailbox in enqueue order with what was sent', async () => {
      expect(await list()).toEqual([]);
      const first = await inbox.sendToInbox(
        alice,
        toPhone,
        { type: 'sas', fromDeviceId: laptop, ciphertext: bytes(9, 64) },
        options,
      );
      const second = await idOf(toPhone, 2);
      const messages = await list();
      expect(messages.map((item) => ({ ...item, ciphertext: plain(item.ciphertext) }))).toEqual([
        {
          messageId: first.status === 'sent' && first.messageId,
          type: 'sas',
          fromDeviceId: laptop,
          ciphertext: plain(bytes(9, 64)),
        },
        { messageId: second, type: 'link', ciphertext: plain(bytes(2, 64)) },
      ]);
      expect(messages[1]).not.toHaveProperty('fromDeviceId');
      expect(second).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
      expect(messages[0]?.messageId).not.toBe(second);
      expect((await inbox.listInbox(alice, toPhone, certified, 1000, 1)).length).toBe(1);
      expect(await listed()).toEqual(sent(9, 2));
    });

    it('copies what comes in and what goes out', async () => {
      const ephPubNew = bytes(7);
      const ciphertext = bytes(1, 64);
      const session = { ...newDevice };
      const sending = inbox.sendToInbox(
        alice,
        { ephPubNew },
        { type: 'link', ciphertext },
        options,
      );
      ephPubNew.fill(0);
      ciphertext.fill(0);
      await sending;
      const claiming = claim(session);
      session.familyId = intruder.familyId;
      const [out] = await claiming;
      out?.ciphertext.fill(0);
      expect(await listed(toOffer, newDevice)).toEqual(sent(1));
      await expect(claim(intruder)).rejects.toMatchObject({ kind: 'not_found' });
    });

    it('keeps one mailbox per user, device and offer', async () => {
      await send(toPhone, 1);
      await send({ deviceId: laptop }, 2);
      await send(toOffer, 3);
      await send({ ephPubNew: bytes(8) }, 4);
      await send(toPhone, 5, {}, bob);
      await send(toOffer, 6, {}, bob);
      expect(await listed()).toEqual(sent(1));
      expect(await listed({ deviceId: laptop }, { familyId: uuid(9), deviceId: laptop })).toEqual(
        sent(2),
      );
      expect(await listed(toOffer, newDevice)).toEqual(sent(3));
      expect(await listed({ ephPubNew: bytes(8) }, newDevice)).toEqual(sent(4));
      expect(await listed(toPhone, certified, 1000, bob)).toEqual(sent(5));
      expect(await listed(toOffer, intruder, 1000, bob)).toEqual(sent(6));
    });

    it.each([
      ['another device', { familyId: uuid(4), deviceId: laptop }],
      ['a provisional session', newDevice],
    ])('refuses a device mailbox to %s', async (_, session) => {
      const id = await idOf(toPhone, 1);
      await expect(list(toPhone, session)).rejects.toMatchObject({ kind: 'not_found' });
      await expect(ack([id], toPhone, session)).rejects.toMatchObject({ kind: 'not_found' });
      await expect(list({ deviceId: laptop })).rejects.toMatchObject({ kind: 'not_found' });
      expect(await listed()).toEqual(sent(1));
    });

    it('gives an offer to the first provisional session that lists it', async () => {
      expect(await claim(intruder)).toEqual([]);
      const id = await idOf(toOffer, 1);
      await expect(claim(certified)).rejects.toMatchObject({ kind: 'not_found' });
      for (const session of [certified, intruder]) {
        await expect(ack([id], toOffer, session)).rejects.toMatchObject({ kind: 'not_found' });
      }
      expect(await listed(toOffer, newDevice)).toEqual(sent(1));
      for (const session of [intruder, certified]) {
        await expect(claim(session)).rejects.toMatchObject({ kind: 'not_found' });
        await expect(ack([id], toOffer, session)).rejects.toMatchObject({ kind: 'not_found' });
      }
      await send(toOffer, 2);
      expect(await listed(toOffer, newDevice)).toEqual(sent(1, 2));
      // The same family once its device is certified.
      await ack([id], toOffer, { ...newDevice, deviceId: laptop });
      expect(await listed(toOffer, newDevice)).toEqual(sent(2));
    });

    it('never claims on an ack or on a missing offer', async () => {
      await expect(ack([], toOffer, newDevice)).rejects.toMatchObject({ kind: 'not_found' });
      expect(await claim(intruder)).toEqual([]);
      const id = await idOf(toOffer, 1);
      await expect(ack([id], toOffer, intruder)).rejects.toMatchObject({ kind: 'not_found' });
      expect(await listed(toOffer, newDevice)).toEqual(sent(1));
    });

    it.each(orders)('lets one of two claiming sessions win (reversed: %s)', async (reversed) => {
      await send(toOffer, 1);
      const results = await settle([() => claim(newDevice), () => claim(intruder)], reversed);
      const winner = results[0]?.status === 'fulfilled' ? newDevice : intruder;
      const loser = winner === newDevice ? intruder : newDevice;
      expect(results[winner === newDevice ? 0 : 1]).toMatchObject({
        ...done,
        value: await claim(winner),
      });
      expect(results[winner === newDevice ? 1 : 0]).toMatchObject(notFound);
      expect(await listed(toOffer, winner)).toEqual(sent(1));
      await expect(claim(loser)).rejects.toMatchObject({ kind: 'not_found' });
    });

    it('acks only the named messages of that mailbox, repeatably', async () => {
      const ids = [await idOf(toPhone, 1), await idOf(toPhone, 2), await idOf(toPhone, 3)];
      const other = await idOf({ deviceId: laptop }, 4);
      await ack([ids[1] as string, other, uuid(99)]);
      await ack([ids[1] as string]);
      await ack([]);
      expect(await listed()).toEqual(sent(1, 3));
      expect(
        await list({ deviceId: laptop }, { familyId: uuid(9), deviceId: laptop }),
      ).toHaveLength(1);
    });

    it('accepts an ack of a mailbox nothing was sent to', async () => {
      await ack([uuid(99)]);
      expect(await list()).toEqual([]);
    });

    it.each(orders)('keeps a message sent beside an ack (reversed: %s)', async (reversed) => {
      const id = await idOf(toPhone, 1);
      await list();
      await settle<unknown>([() => send(toPhone, 2), () => ack([id])], reversed);
      expect(await listed()).toEqual(sent(2));
    });

    it.each(orders)('never exceeds the cap in parallel (reversed: %s)', async (reversed) => {
      for (const mailbox of [toPhone, toOffer]) {
        const results = await settle(
          [1, 2, 3, 4, 5].map((seed) => () => send(mailbox, seed)),
          reversed,
        );
        const session = mailbox === toPhone ? certified : newDevice;
        const stored = await list(mailbox, session);
        expect(stored).toHaveLength(3);
        let full = 0;
        for (const [i, result] of results.entries()) {
          if (result.status === 'rejected') throw result.reason;
          if (result.value.status === 'inbox_full') {
            expect(result.value).toEqual({ status: 'inbox_full' });
            full++;
          } else {
            const sentMessage = result.value;
            expect(sentMessage.status).toBe('sent');
            const item = stored.find((m) => m.messageId === sentMessage.messageId);
            expect(item && plain(item.ciphertext)).toEqual(plain(bytes(i + 1, 64)));
          }
        }
        expect(full).toBe(2);
      }
    });

    it('frees the cap on an ack and on expiry', async () => {
      await send(toPhone, 1, { expiresAt: 2000 });
      const id = await idOf(toPhone, 2);
      await send(toPhone, 3);
      expect(await send(toPhone, 4)).toEqual({ status: 'inbox_full' });
      expect(await send(toPhone, 4, { now: 1999 })).toEqual({ status: 'inbox_full' });
      await ack([id]);
      expect(await send(toPhone, 4)).toMatchObject({ status: 'sent' });
      expect(await send(toPhone, 5, { now: 2000 })).toMatchObject({ status: 'sent' });
      expect(await listed(toPhone, certified, 2000)).toEqual(sent(3, 4, 5));
    });

    it('hides a message from its expiry on, the offer from that of its first send', async () => {
      await send(toPhone, 1, { expiresAt: 2000 });
      await send(toPhone, 2, { expiresAt: 3000 });
      expect(await listed(toPhone, certified, 1999)).toEqual(sent(1, 2));
      expect(await listed(toPhone, certified, 2000)).toEqual(sent(2));
      await send(toOffer, 3, { expiresAt: 2000 });
      await send(toOffer, 4, { expiresAt: 3000 });
      expect(await claim(newDevice, 1999)).toHaveLength(2);
      for (const session of [newDevice, intruder]) {
        await expect(claim(session, 2000)).rejects.toMatchObject({ kind: 'not_found' });
      }
      await expect(ack([], toOffer, newDevice, 2000)).rejects.toMatchObject({ kind: 'not_found' });
      await expect(send(toOffer, 5, { now: 2000 })).rejects.toMatchObject({ kind: 'not_found' });
    });

    it('does not claim an expired offer', async () => {
      await send(toOffer, 1, { expiresAt: 2000 });
      await expect(claim(intruder, 2000)).rejects.toMatchObject({ kind: 'not_found' });
      expect(await claim(newDevice, 1999)).toHaveLength(1);
    });

    it('ends only the offers the session claimed, for good', async () => {
      const second: Mailbox = { ephPubNew: bytes(8) };
      const third: Mailbox = { ephPubNew: bytes(9) };
      await send(toOffer, 1);
      await send(second, 2);
      await send(third, 3);
      await send(toPhone, 4);
      await send(toOffer, 5, {}, bob);
      await claim();
      await list(toOffer, newDevice, 1000, bob);
      await list(second, intruder);
      await inbox.endOffers(alice, newDevice);
      await inbox.endOffers(alice, newDevice);
      await inbox.endOffers(alice, certified);
      await expect(claim()).rejects.toMatchObject({ kind: 'not_found' });
      await expect(claim(intruder)).rejects.toMatchObject({ kind: 'not_found' });
      await expect(ack([], toOffer, newDevice)).rejects.toMatchObject({ kind: 'not_found' });
      await expect(send(toOffer, 6)).rejects.toMatchObject({ kind: 'not_found' });
      expect(await listed(second, intruder)).toEqual(sent(2));
      expect(await listed(third, newDevice)).toEqual(sent(3));
      expect(await listed()).toEqual(sent(4));
      expect(await listed(toOffer, newDevice, 1000, bob)).toEqual(sent(5));
    });

    it.each(orders)('never revives an offer ended beside a send (%s)', async (reversed) => {
      await send(toOffer, 1);
      await claim();
      await settle<unknown>(
        [() => send(toOffer, 2), () => inbox.endOffers(alice, newDevice)],
        reversed,
      );
      await expect(claim()).rejects.toMatchObject({ kind: 'not_found' });
      await expect(claim(intruder)).rejects.toMatchObject({ kind: 'not_found' });
    });

    it.each(orders)('creates one offer for parallel first sends (%s)', async (reversed) => {
      const results = await settle([() => send(toOffer, 1), () => send(toOffer, 2)], reversed);
      const stored = await list(toOffer, newDevice);
      expect(stored).toHaveLength(2);
      for (const [i, result] of results.entries()) {
        if (result.status === 'rejected') throw result.reason;
        const sentMessage = result.value;
        if (sentMessage.status !== 'sent') throw new Error(sentMessage.status);
        const item = stored.find((m) => m.messageId === sentMessage.messageId);
        expect(item && plain(item.ciphertext)).toEqual(plain(bytes(i + 1, 64)));
      }
    });

    it('purges what has expired and nothing else', async () => {
      await send(toPhone, 1, { expiresAt: 2000 });
      await send(toPhone, 2, { expiresAt: 3000 });
      await send(toOffer, 3, { expiresAt: 2000 });
      await send(toOffer, 4, { expiresAt: 3000 });
      const live: Mailbox = { ephPubNew: bytes(8) };
      await send(live, 5, { expiresAt: 3000 });
      await send(live, 6, { expiresAt: 2000 });
      await claim();
      await send(toPhone, 7, { expiresAt: 2000 }, bob);
      await inbox.purgeInbox(alice, 2000);
      // Listing at an earlier time shows what is still stored.
      expect(await listed()).toEqual(sent(2));
      expect(await claim(intruder)).toEqual([]);
      expect(await listed(live, newDevice)).toEqual(sent(5));
      expect(await listed(toPhone, certified, 1000, bob)).toEqual(sent(7));
    });

    it('keeps an ended offer ended until it expires', async () => {
      await send(toOffer, 1);
      await claim();
      await inbox.endOffers(alice, newDevice);
      await inbox.purgeInbox(alice, 4999);
      await expect(claim()).rejects.toMatchObject({ kind: 'not_found' });
      await inbox.purgeInbox(alice, 5000);
      expect(await claim()).toEqual([]);
    });

    it.each(orders)('keeps a message sent beside a purge (%s)', async (reversed) => {
      await send(toPhone, 1, { expiresAt: 2000 });
      await settle<unknown>(
        [() => send(toPhone, 2, { now: 2000 }), () => inbox.purgeInbox(alice, 2000)],
        reversed,
      );
      expect(await listed()).toEqual(sent(2));
    });

    it.each([
      ['cap', { cap: 0 }],
      ['cap', { cap: 1.5 }],
      ['now', { now: -1 }],
      ['expiresAt', { expiresAt: NaN }],
      ['expiry in the past', { expiresAt: 1000 }],
    ])('refuses a send with a bad %s and creates no offer', async (_, change) => {
      await expect(send(toOffer, 1, change)).rejects.toBeInstanceOf(RangeError);
      expect(await claim()).toEqual([]);
      await send(toPhone, 2);
      await expect(send(toPhone, 1, change)).rejects.toBeInstanceOf(RangeError);
      expect(await listed()).toEqual(sent(2));
    });

    it.each([
      [-1, 25],
      [1000, 0],
      [1000, 1.5],
    ])('refuses a list at %s with limit %s and claims nothing', async (now, limit) => {
      await send(toOffer, 1);
      await expect(inbox.listInbox(alice, toOffer, intruder, now, limit)).rejects.toBeInstanceOf(
        RangeError,
      );
      expect(await listed(toOffer, newDevice)).toEqual(sent(1));
    });

    it('refuses a bad time on ack and purge and deletes nothing', async () => {
      const id = await idOf(toPhone, 1);
      await expect(ack([id], toPhone, certified, -1)).rejects.toBeInstanceOf(RangeError);
      await expect(inbox.purgeInbox(alice, Infinity)).rejects.toBeInstanceOf(RangeError);
      await inbox.purgeInbox(bob, 1000);
      expect(await listed()).toEqual(sent(1));
    });
  });
}
