import { z } from 'zod';
import { interval } from './presence.js';

const factor = z.number().positive();

export const cachesSchema = z
  .object({
    global_factor: factor.default(1),
    per_cache: z.record(z.string(), factor).default({}),
    entry_ttl: interval('30m'),
  })
  .strict()
  .prefault({});

export type CachesConfig = z.infer<typeof cachesSchema>;

export const secretPaths: readonly string[] = [];
