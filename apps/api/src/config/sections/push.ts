import { z } from 'zod';
import { duration } from '../units.js';
import { interval } from './presence.js';

// Strict on purpose: no key may ever put content into a payload (INVARIANT #20).
export const pushSchema = z
  .object({
    enabled: z.boolean().default(true),
    jitter_delay: duration().prefault('0s'),
    timeout: interval('10s'),
    retry: z
      .object({
        max_attempts: z.number().int().min(1).default(5),
        backoff: interval('30s'),
      })
      .strict()
      .prefault({}),
  })
  .strict()
  .prefault({});

export type PushConfig = z.infer<typeof pushSchema>;

export const secretPaths: readonly string[] = [];
