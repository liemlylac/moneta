import { getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import * as lookup from './lookup.js';
import * as reference from './reference.js';
import * as space from './space.js';
import * as user from './user.js';

export * from './lookup.js';
export * from './reference.js';
export * from './space.js';
export * from './user.js';

// The shard key column of each table; null marks a reference table.
export type ShardKeys = Readonly<Record<string, string | null>>;

const tablesOf = (group: object) => Object.values(group).filter((value) => is(value, PgTable));
const keyed = (group: object, key: (table: PgTable) => string | null) =>
  tablesOf(group).map((table) => [getTableName(table), key(table)] as const);

const lookupKeys: Record<string, string> = {
  usernames: 'username',
  email_hashes: 'email_hash',
  object_ids: 'object_id',
};

export const schemaTables: readonly PgTable[] = [reference, space, user, lookup].flatMap(tablesOf);

export const shardKeys: ShardKeys = Object.fromEntries([
  ...keyed(reference, () => null),
  ...keyed(space, () => 'space_id'),
  ...keyed(user, () => 'user_id'),
  ...keyed(lookup, (table) => lookupKeys[getTableName(table)] as string),
]);
