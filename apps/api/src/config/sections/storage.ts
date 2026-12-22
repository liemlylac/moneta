import { z } from 'zod';
import { duration } from '../units.js';
import { instanceSchema } from './instance.js';

const text = z.string().min(1);

const connection = {
  host: text,
  port: z.number().int().min(1).max(65535).default(5432),
  database: text,
  user: text,
  password: text,
  sslmode: z
    .enum(['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'])
    .nullable()
    .default(null),
  ca_file: text.nullable().default(null),
};

// A mistyped role would silently fall back to the main user, so only real roles are accepted.
const workerRole = instanceSchema.unwrap().shape.roles.unwrap().element.exclude(['all']);

const positiveDuration = (value: string) =>
  duration()
    .prefault(value)
    .refine((ms) => ms > 0, 'must be greater than zero');

const pool = z
  .object({
    min: z.number().int().min(0).default(5),
    max: z.number().int().min(1).default(20),
  })
  .strict()
  .refine(({ min, max }) => min <= max, { path: ['min'], message: 'must not exceed pool.max' })
  .prefault({});

const postgres = z
  .object({
    ...connection,
    pool,
    statement_timeout: positiveDuration('30s'),
    read_replicas: z.array(z.strictObject(connection)).default([]),
    role_credentials: z
      .partialRecord(workerRole, z.strictObject({ user: text, password: text }))
      .default({}),
    citus: z.boolean().default(false),
  })
  .strict();

const migrations = z
  .object({
    run_on_start: z.boolean().default(true),
    background: z
      .object({
        batch_size: z.number().int().min(1).default(100),
        batch_duration: positiveDuration('100ms'),
        sleep: duration().prefault('1s'),
      })
      .strict()
      .prefault({}),
  })
  .strict()
  .prefault({});

export const storageSchema = z
  .object({
    driver: z.enum(['postgres', 'memory']).default('postgres'),
    postgres: postgres.optional(),
    migrations,
  })
  .strict()
  .refine((storage) => storage.driver !== 'postgres' || storage.postgres !== undefined, {
    path: ['postgres'],
    message: 'required when driver is postgres',
  })
  .prefault({});

export type StorageConfig = z.infer<typeof storageSchema>;

export const secretPaths: readonly string[] = [
  'storage.postgres.password',
  'storage.postgres.role_credentials.*.password',
  'storage.postgres.read_replicas[].password',
];
