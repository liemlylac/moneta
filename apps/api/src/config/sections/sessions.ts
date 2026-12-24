import { z } from 'zod';
import { MAX_DEVICES_PER_USER } from '../ceilings.js';
import { duration, type DurationOptions } from '../units.js';

const lifetime = (options?: DurationOptions) =>
  duration(options).refine((ms) => ms > 0, 'must be greater than zero');

const dpop = z
  .object({
    nonce_lifetime: lifetime().prefault('5m'),
    max_clock_skew: lifetime().prefault('60s'),
  })
  .strict()
  .prefault({});

export const sessionsSchema = z
  .object({
    access_token_lifetime: lifetime().prefault('10m'),
    refresh_token_idle_lifetime: lifetime({ infinity: true }).prefault('90d'),
    session_lifetime: lifetime({ infinity: true }).prefault('infinity'),
    max_devices_per_user: z
      .number()
      .int()
      .min(1)
      .max(MAX_DEVICES_PER_USER)
      .default(MAX_DEVICES_PER_USER),
    delete_stale_devices_after: lifetime().nullable().default(null),
    dpop,
    websocket_ticket_lifetime: lifetime().prefault('30s'),
  })
  .strict()
  .prefault({});

export type SessionsConfig = z.infer<typeof sessionsSchema>;

export const secretPaths: readonly string[] = [];
