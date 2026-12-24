import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { bytea, time } from './columns.js';

const count = (name: string) => bigint(name, { mode: 'number' });

export const spaces = pgTable('spaces', {
  spaceId: uuid('space_id').primaryKey(),
  kind: text('kind').notNull(),
  parentSpaceId: uuid('parent_space_id'),
  revision: count('revision').notNull(),
  // Null until a genesis transition is applied.
  epoch: integer('epoch'),
  nextSeq: count('next_seq').notNull().default(1),
});

export const spaceMembers = pgTable(
  'space_members',
  {
    spaceId: uuid('space_id').notNull(),
    userId: text('user_id').notNull(),
    serverName: text('server_name').notNull(),
    role: text('role').notNull(),
    // Spaces.get answers members in the order of the transition.
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.spaceId, t.userId, t.serverName] })],
);

const envelope = {
  spaceId: uuid('space_id').notNull(),
  recordId: uuid('record_id').notNull(),
  seq: count('seq').notNull(),
  epoch: integer('epoch').notNull(),
  schemaVersion: smallint('schema_version').notNull(),
  format: smallint('format').notNull(),
  authorDeviceId: uuid('author_device_id').notNull(),
  version: integer('version').notNull(),
  devSeq: count('dev_seq').notNull(),
  prevHash: bytea('prev_hash').notNull(),
  nonce: bytea('nonce').notNull(),
  signature: bytea('signature').notNull(),
};

export const records = pgTable(
  'records',
  {
    ...envelope,
    ciphertext: bytea('ciphertext').notNull(),
    updatedAt: time('updated_at').notNull(),
    deletedAt: time('deleted_at'),
  },
  (t) => [
    primaryKey({ columns: [t.spaceId, t.recordId] }),
    uniqueIndex('records_space_seq').on(t.spaceId, t.seq),
    uniqueIndex('records_space_dev_seq').on(t.spaceId, t.authorDeviceId, t.devSeq),
  ],
);

export const recordStubs = pgTable(
  'record_stubs',
  {
    ...envelope,
    ciphertextHash: bytea('ciphertext_hash').notNull(),
    supersededAt: time('superseded_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.spaceId, t.recordId, t.version, t.authorDeviceId] }),
    uniqueIndex('record_stubs_space_seq').on(t.spaceId, t.seq),
    // A push checks dev_seq against stubs too.
    index('record_stubs_space_dev_seq').on(t.spaceId, t.authorDeviceId, t.devSeq),
  ],
);

export const pushRefusals = pgTable(
  'push_refusals',
  {
    spaceId: uuid('space_id').notNull(),
    recordId: uuid('record_id').notNull(),
    version: integer('version').notNull(),
    authorDeviceId: uuid('author_device_id').notNull(),
    reason: text('reason').notNull(),
    createdAt: time('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.spaceId, t.recordId, t.version, t.authorDeviceId] })],
);

export const transitionRecords = pgTable(
  'transition_records',
  { spaceId: uuid('space_id').notNull(), recordId: uuid('record_id').notNull() },
  (t) => [primaryKey({ columns: [t.spaceId, t.recordId] })],
);

export const spaceOutbox = pgTable(
  'space_outbox',
  {
    spaceId: uuid('space_id').notNull(),
    // UUIDv7, so it also gives the order of entries across partitions.
    localId: uuid('local_id').notNull(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull(),
    leasedUntil: time('leased_until'),
    processedAt: time('processed_at'),
  },
  (t) => [
    primaryKey({ columns: [t.spaceId, t.localId] }),
    index('space_outbox_pending')
      .on(t.localId)
      .where(sql`${t.processedAt} is null`),
  ],
);
