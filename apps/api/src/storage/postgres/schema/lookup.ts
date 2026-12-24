import { pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { time } from './columns.js';

export const usernames = pgTable('usernames', {
  username: text('username').primaryKey(),
  userId: text('user_id').notNull(),
  releasedUntil: time('released_until'),
});

export const emailHashes = pgTable('email_hashes', {
  emailHash: text('email_hash').primaryKey(),
  userId: text('user_id').notNull(),
});

export const objectIds = pgTable('object_ids', {
  objectId: uuid('object_id').primaryKey(),
  userId: text('user_id').notNull(),
});
