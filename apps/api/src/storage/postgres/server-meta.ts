import { serverName } from '../keys.js';
import type { ServerMeta } from '../ports/server-meta.js';
import { query, type Queryable } from './client.js';

const SERVER_NAME = 'server_name';
const METADATA = 'metadata:';

export function createServerMeta(db: Queryable): ServerMeta {
  // The update changes nothing; it makes the statement return the stored row on conflict.
  async function getOrInsert(key: string, value: string): Promise<string> {
    const { rows } = await query<{ value: string }>(
      db,
      `insert into server_meta (key, value) values ($1, $2)
       on conflict (key) do update set value = server_meta.value
       returning value`,
      [key, value],
    );
    return rows[0]?.value ?? value;
  }
  return {
    async getServerName() {
      const { rows } = await query<{ value: string }>(
        db,
        'select value from server_meta where key = $1',
        [SERVER_NAME],
      );
      return rows[0] && serverName(rows[0].value);
    },
    async putServerNameIfAbsent(name) {
      return serverName(await getOrInsert(SERVER_NAME, name));
    },
    async getOrCreate(key, value) {
      return getOrInsert(METADATA + key, value);
    },
  };
}
