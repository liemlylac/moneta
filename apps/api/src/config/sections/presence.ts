import { z } from 'zod';
import { duration } from '../units.js';

export const interval = (fallback: string) =>
  duration()
    .prefault(fallback)
    .refine((ms) => ms > 0, 'must be greater than zero');

export const presenceSchema = z
  .object({
    enabled: z.boolean().default(true),
    idle_timeout: interval('5m'),
    offline_timeout: interval('90s'),
    last_active_granularity: interval('5m'),
    max_subscriptions: z.number().int().min(1).default(200),
  })
  .strict()
  .prefault({});

export const ephemeralSchema = z
  .object({ enabled: z.boolean().default(true), max_age: interval('10s') })
  .strict()
  .prefault({});

export type PresenceConfig = z.infer<typeof presenceSchema>;
export type EphemeralConfig = z.infer<typeof ephemeralSchema>;

export const secretPaths: readonly string[] = [];
