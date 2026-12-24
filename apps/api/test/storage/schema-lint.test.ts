import { getTableName } from 'drizzle-orm';
import {
  doublePrecision,
  foreignKey,
  pgTable,
  primaryKey,
  real,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { lintSchema } from '../../src/storage/postgres/schema-lint.js';
import { schemaTables, shardKeys } from '../../src/storage/postgres/schema/index.js';

const shards = { bad: 'user_id', parent: 'user_id', other: 'space_id', meta: null };
const lint = (table: Parameters<typeof lintSchema>[0][number]) => lintSchema([table], shards);
const columns = () => ({ userId: text('user_id').notNull(), id: text('id').notNull() });

const parent = pgTable('parent', columns(), (t) => [primaryKey({ columns: [t.userId, t.id] })]);
const other = pgTable('other', { spaceId: text('space_id').primaryKey() });
const meta = pgTable('meta', { key: text('key').primaryKey() });

describe('lintSchema', () => {
  it('passes the real schema, every table of which has a shard key', () => {
    expect(lintSchema(schemaTables, shardKeys)).toEqual([]);
    expect(schemaTables.map((table) => getTableName(table)).sort()).toEqual(
      Object.keys(shardKeys).sort(),
    );
  });

  it('fails a table with no shard key', () => {
    expect(lint(pgTable('lost', columns()))).toEqual(['lost: no shard key assigned']);
  });

  it.each([
    [
      'a column primary key',
      pgTable('bad', { userId: text('user_id'), id: text('id').primaryKey() }),
    ],
    ['a column unique', pgTable('bad', { userId: text('user_id'), id: text('id').unique() })],
    [
      'a composite primary key',
      pgTable('bad', columns(), (t) => [primaryKey({ columns: [t.id] })]),
    ],
    ['a unique constraint', pgTable('bad', columns(), (t) => [unique().on(t.id)])],
    ['a unique index', pgTable('bad', columns(), (t) => [uniqueIndex('i').on(t.id)])],
  ])('fails %s without the shard key', (_, table) => {
    expect(lint(table)).toEqual(['bad: unique (id) lacks user_id']);
  });

  it.each(['amount', 'occurred_at', 'category_id', 'type', 'tx_note', 'balance_cents', 'body'])(
    'fails the banned column %s',
    (name) => {
      const table = pgTable('bad', { userId: text('user_id'), value: text(name) });
      expect(lint(table)).toEqual([`bad.${name}: banned column name`]);
    },
  );

  it.each([real('x'), doublePrecision('x'), real('x').array()])('fails a float column', (x) => {
    expect(lint(pgTable('bad', { x }))).toEqual(['bad.x: float column']);
  });

  it('allows a foreign key inside one shard key or to a reference table', () => {
    const table = pgTable('bad', columns(), (t) => [
      foreignKey({ columns: [t.userId, t.id], foreignColumns: [parent.userId, parent.id] }),
      foreignKey({ columns: [t.id], foreignColumns: [meta.key] }),
    ]);
    expect(lint(table)).toEqual([]);
  });

  it.each([
    ['to another shard key', () => other.spaceId, 'other'],
    ['that skips the shard key', () => parent.id, 'parent'],
  ])('fails a foreign key %s', (_, target, name) => {
    const table = pgTable('bad', columns(), (t) => [
      foreignKey({ columns: [t.id], foreignColumns: [target()] }),
    ]);
    expect(lint(table)).toEqual([`bad: foreign key to ${name} crosses shards`]);
  });
});
