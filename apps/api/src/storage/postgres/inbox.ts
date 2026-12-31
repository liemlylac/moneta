import { uuidv7 } from '@moneta/schema';
import type pg from 'pg';
import { NotFoundError } from '../errors.js';
import { deviceId, type UserId } from '../keys.js';
import type { Inbox, InboxMessage, InboxSession, Mailbox } from '../ports/inbox.js';
import { assertInteger } from './client.js';
import { firstRow, transaction, type Run } from './users.js';

type Message = {
  message_id: string;
  kind: InboxMessage['type'];
  from_device_id: string | null;
  ciphertext: Buffer;
};

function address(mailbox: Mailbox) {
  return mailbox.ephPubNew === undefined
    ? ({ column: 'device_id', key: mailbox.deviceId } as const)
    : ({ column: 'eph_pub_new', key: Buffer.from(mailbox.ephPubNew) } as const);
}
type Address = ReturnType<typeof address>;

async function authorize(
  run: Run,
  user: UserId,
  box: Address,
  { familyId, deviceId: device }: InboxSession,
  now: number,
  claim: boolean,
) {
  if (box.column === 'device_id') {
    if (device !== box.key) throw new NotFoundError();
    return true;
  }
  const offer = await firstRow<{ ended: boolean; expires_at: Date; claimed_by: string | null }>(
    run,
    'select ended, expires_at, claimed_by from inbox_offers where user_id = $1 and eph_pub_new = $2 for update',
    [user, box.key],
  );
  if (!offer && claim) return false;
  if (!offer || offer.ended || offer.expires_at.getTime() <= now) throw new NotFoundError();
  if (offer.claimed_by === null) {
    if (!claim || device !== undefined) throw new NotFoundError();
    await run('update inbox_offers set claimed_by = $3 where user_id = $1 and eph_pub_new = $2', [
      user,
      box.key,
      familyId,
    ]);
  } else if (offer.claimed_by !== familyId) throw new NotFoundError();
  return true;
}

// UUID generators in different workers need not agree on the clock or same-ms ordering.
function nextMessageId(last: string | null) {
  const id = uuidv7();
  if (!last || last < id) return id;
  const ms = Number.parseInt(last.slice(0, 13).replace('-', ''), 16) + 1;
  const stamp = ms.toString(16).padStart(12, '0');
  return stamp.slice(0, 8) + '-' + stamp.slice(8) + id.slice(13);
}

export function createInbox(pool: pg.Pool): Inbox {
  // Also covers absent users and device mailboxes, which have no parent row to lock.
  function locked<T>(user: UserId, work: (run: Run) => Promise<T>) {
    return transaction(pool, async ({ run }) => {
      await run('select pg_advisory_xact_lock(1, hashtext($1))', [user]);
      return work(run);
    });
  }
  return {
    async sendToInbox(user, mailbox, { type, fromDeviceId, ciphertext }, { cap, now, expiresAt }) {
      assertInteger('cap', cap, 1);
      assertInteger('now', now, 0);
      assertInteger('expiresAt', expiresAt, now + 1);
      const { column, key } = address(mailbox);
      const payload = Buffer.from(ciphertext);
      const expiry = new Date(expiresAt);
      return locked(user, async (run) => {
        if (column === 'eph_pub_new') {
          await run(
            `insert into inbox_offers (user_id,eph_pub_new,expires_at)
            values ($1,$2,$3) on conflict do nothing`,
            [user, key, expiry],
          );
          const offer = await run(
            `select 1 from inbox_offers where user_id=$1 and eph_pub_new=$2
            and not ended and expires_at > $3 for update`,
            [user, key, new Date(now)],
          );
          if (!offer.rowCount) throw new NotFoundError();
        }
        const latest = await firstRow<{ message_id: string; live: string }>(
          run,
          `select message_id, count(*) filter (where expires_at > $3) over () as live
           from (select message_id, expires_at from inbox_messages
                 where user_id = $1 and ${column} = $2 for update) as mailbox
           order by message_id desc limit 1`,
          [user, key, new Date(now)],
        );
        if (latest && Number(latest.live) >= cap) return { status: 'inbox_full' };
        const messageId = nextMessageId(latest?.message_id ?? null);
        await run(
          `insert into inbox_messages (user_id,${column},message_id,kind,from_device_id,ciphertext,expires_at)
          values ($1,$2,$3,$4,$5,$6,$7)`,
          [user, key, messageId, type, fromDeviceId, payload, expiry],
        );
        return { status: 'sent', messageId };
      });
    },
    async listInbox(user, mailbox, session, now, limit) {
      assertInteger('now', now, 0);
      assertInteger('limit', limit, 1);
      const box = address(mailbox);
      const caller = { ...session };
      return locked(user, async (run) => {
        if (!(await authorize(run, user, box, caller, now, true))) return [];
        const { rows } = await run<Message>(
          `select message_id,kind,from_device_id,ciphertext from inbox_messages
          where user_id=$1 and ${box.column}=$2 and expires_at > $3 order by message_id limit $4`,
          [user, box.key, new Date(now), limit],
        );
        return rows.map((row) => ({
          messageId: row.message_id,
          type: row.kind,
          ...(row.from_device_id && { fromDeviceId: deviceId(row.from_device_id) }),
          ciphertext: new Uint8Array(row.ciphertext),
        }));
      });
    },
    async ackInbox(user, mailbox, session, messageIds, now) {
      assertInteger('now', now, 0);
      const box = address(mailbox);
      const caller = { ...session };
      const ids = [...messageIds];
      await locked(user, async (run) => {
        await authorize(run, user, box, caller, now, false);
        await run(
          `delete from inbox_messages where user_id=$1 and ${box.column}=$2
          and message_id::text = any($3::text[])`,
          [user, box.key, ids],
        );
      });
    },
    async endOffers(user, { familyId }) {
      await locked(user, async (run) => {
        await run(
          `with ended as (
          update inbox_offers set ended=true where user_id=$1 and claimed_by=$2 returning eph_pub_new
        ) delete from inbox_messages where user_id=$1 and eph_pub_new in (select eph_pub_new from ended)`,
          [user, familyId],
        );
      });
    },
    async purgeInbox(user, now) {
      assertInteger('now', now, 0);
      await locked(user, async (run) => {
        await run(
          `with expired as (
          delete from inbox_offers where user_id=$1 and expires_at <= $2 returning eph_pub_new
        ) delete from inbox_messages where user_id=$1 and
          (expires_at <= $2 or eph_pub_new in (select eph_pub_new from expired))`,
          [user, new Date(now)],
        );
      });
    },
  };
}
