import { pgTable, text } from 'drizzle-orm/pg-core';

export const serverMeta = pgTable('server_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
