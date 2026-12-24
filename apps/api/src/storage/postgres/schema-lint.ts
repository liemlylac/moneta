import { getTableName } from 'drizzle-orm';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import type { ShardKeys } from './schema/index.js';

// INVARIANT #1, matched on whole words of a column name.
const banned =
  /(^|_)(amount|currency|occurred_at|category|type|note|merchant|balance|body|sender_name)s?(_|$)/;
const floating = /^(real|double precision|float)/;

type Named = { name?: string };

function uniqueSets(table: PgTable): string[][] {
  const { columns, primaryKeys, uniqueConstraints, indexes } = getTableConfig(table);
  return [
    ...columns.filter((column) => column.primary).map((column) => [column.name]),
    ...columns.filter((column) => column.isUnique).map((column) => [column.name]),
    ...primaryKeys.map((key) => key.columns.map((column) => column.name)),
    ...uniqueConstraints.map((constraint) => constraint.columns.map((column) => column.name)),
    ...indexes
      .filter(({ config }) => config.unique)
      .map(({ config }) => config.columns.map((column) => (column as Named).name ?? '')),
  ];
}

function crossesShards(table: PgTable, shards: ShardKeys): string[] {
  const own = shards[getTableName(table)];
  return getTableConfig(table).foreignKeys.flatMap((foreignKey) => {
    const { columns, foreignColumns, foreignTable } = foreignKey.reference();
    const target = shards[getTableName(foreignTable)];
    if (target === null) return [];
    const at = columns.findIndex((column) => column.name === own);
    const sameShard = target === own && at >= 0 && foreignColumns[at]?.name === target;
    return sameShard ? [] : [getTableName(foreignTable)];
  });
}

/** Answers one line per violation of the D20 shard rules and INVARIANTS #1 and #6. */
export function lintSchema(tables: readonly PgTable[], shards: ShardKeys): string[] {
  return tables.flatMap((table) => {
    const name = getTableName(table);
    const shard = shards[name];
    const columns = getTableConfig(table).columns.flatMap((column) => [
      ...(banned.test(column.name) ? [`${name}.${column.name}: banned column name`] : []),
      ...(floating.test(column.getSQLType()) ? [`${name}.${column.name}: float column`] : []),
    ]);
    if (shard === undefined) return [`${name}: no shard key assigned`, ...columns];
    const keys =
      shard === null
        ? []
        : uniqueSets(table)
            .filter((set) => !set.includes(shard))
            .map((set) => `${name}: unique (${set.join(', ')}) lacks ${shard}`);
    const references = crossesShards(table, shards).map(
      (target) => `${name}: foreign key to ${target} crosses shards`,
    );
    return [...columns, ...keys, ...references];
  });
}
