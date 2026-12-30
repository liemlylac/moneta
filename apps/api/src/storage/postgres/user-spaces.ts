import { spaceId } from '../keys.js';
import type { UserSpaces } from '../ports/user-spaces.js';
import { assertInteger, query, type Queryable } from './client.js';

export function createUserSpaces(db: Queryable): UserSpaces {
  return {
    async add(user, space) {
      await query(
        db,
        'insert into user_spaces (user_id, space_id) values ($1, $2) on conflict do nothing',
        [user, space],
      );
    },
    async remove(user, space) {
      await query(db, 'delete from user_spaces where user_id = $1 and space_id = $2', [
        user,
        space,
      ]);
    },
    async list(user, after, limit) {
      assertInteger('limit', limit, 0);
      const { rows } = await query<{ space_id: string }>(
        db,
        `select space_id from user_spaces where user_id = $1
         and ($2::uuid is null or space_id > $2) order by space_id limit $3`,
        [user, after, limit],
      );
      return rows.map((row) => spaceId(row.space_id));
    },
  };
}
