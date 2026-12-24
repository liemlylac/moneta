import { AlreadyExistsError, ConflictError } from '../errors.js';
import { userId } from '../keys.js';
import type { Lookups } from '../ports/lookups.js';
import { assertInteger, query, type Queryable } from './client.js';

type Owner = { user_id: string };

const inserts = {
  username: `insert into usernames (username, user_id) values ($1, $2)
    on conflict (username) do update set user_id = excluded.user_id, released_until = null
    where usernames.released_until is not null
      and (usernames.user_id = excluded.user_id or usernames.released_until <= $3)
    returning user_id`,
  email_hash: `insert into email_hashes (email_hash, user_id) values ($1, $2)
    on conflict (email_hash) do nothing returning user_id`,
  object_id: `insert into object_ids (object_id, user_id) values ($1, $2)
    on conflict (object_id) do nothing returning user_id`,
};

const selects = {
  username: 'select user_id from usernames where username = $1 and released_until is null',
  email_hash: 'select user_id from email_hashes where email_hash = $1',
  object_id: 'select user_id from object_ids where object_id = $1',
};

// Each locks the row and answers the owner it found, so a refusal matches what was changed.
const releaseUsername = `with held as (
    select user_id from usernames
    where username = $1 and (released_until is null or released_until > $3) for update
  ), released as (
    update usernames set released_until = coalesce(released_until, $4)
    where username = $1 and exists (select 1 from held where user_id = $2)
  )
  select user_id from held`;

const deleteEmailHash = `with held as (
    select user_id from email_hashes where email_hash = $1 for update
  ), deleted as (
    delete from email_hashes
    where email_hash = $1 and exists (select 1 from held where user_id = $2)
  )
  select user_id from held`;

export function createLookups(db: Queryable): Lookups {
  return {
    async insertIfAbsent(kind, value, owner) {
      const values = kind === 'username' ? [value, owner, new Date()] : [value, owner];
      const { rowCount } = await query(db, inserts[kind], values);
      if (rowCount === 0) throw new AlreadyExistsError();
    },
    async get(kind, value) {
      const { rows } = await query<Owner>(db, selects[kind], [value]);
      return rows[0] && userId(rows[0].user_id);
    },
    async delete(...[kind, value, expectedUserId, releasedUntil]) {
      let statement = deleteEmailHash;
      const values: unknown[] = [value, expectedUserId];
      if (kind === 'username') {
        assertInteger('releasedUntil', releasedUntil, 0);
        statement = releaseUsername;
        values.push(new Date(), new Date(releasedUntil));
      }
      const { rows } = await query<Owner>(db, statement, values);
      if (rows[0] && rows[0].user_id !== expectedUserId) throw new ConflictError();
    },
  };
}
