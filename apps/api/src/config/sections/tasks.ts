import { z } from 'zod';

const instances = z.array(z.string().min(1)).optional();

/** A task that is not listed runs on every `background` (or `all`) instance. */
export const tasksSchema = z
  .object({
    push_delivery: instances,
    outbox: instances,
    email: instances,
    tombstone_purge: instances,
    quota_recount: instances,
    media_purge: instances,
    federation_send: instances,
  })
  .strict()
  .prefault({});

export const tasksConcurrencySchema = z.number().int().min(1).default(5);

// Matched exactly against the `Origin` header, so only the form a browser sends can ever match.
const origin = z
  .string()
  .refine(
    (value) =>
      /^https?:/.test(value) &&
      !value.includes('*') &&
      URL.canParse(value) &&
      new URL(value).origin === value,
    'expected an origin such as https://app.example.com',
  );

export const corsSchema = z
  .object({ allowed_origins: z.array(origin).default([]) })
  .strict()
  .prefault({});

export type TasksConfig = z.infer<typeof tasksSchema>;
export type CorsConfig = z.infer<typeof corsSchema>;

export const secretPaths: readonly string[] = [];
