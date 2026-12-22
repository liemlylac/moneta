import { z } from 'zod';
import { duration, parseDuration } from '../units.js';
import { interval } from './presence.js';

const TOMBSTONE_FLOOR_MS = parseDuration('90d');

export const retentionSchema = z
  .object({
    // INVARIANT #10: rows are removed only after 90 days.
    tombstone_purge_after: duration()
      .prefault('90d')
      .refine((ms) => ms >= TOMBSTONE_FLOOR_MS, 'must be at least 90d'),
    client_ip_max_age: interval('28d').nullable(),
    audit_log_max_age: interval('365d'),
    outbox_max_age: interval('7d'),
    deleted_account_grace: interval('30d'),
  })
  .strict()
  .prefault({});

export type RetentionConfig = z.infer<typeof retentionSchema>;

export const secretPaths: readonly string[] = [];
