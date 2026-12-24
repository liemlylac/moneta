import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/storage/postgres/schema/{lookup,reference,space,user}.ts',
  out: './drizzle',
});
