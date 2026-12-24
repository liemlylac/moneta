import { z } from 'zod';
import {
  MAX_MEMBERS_PER_SPACE,
  MAX_PULL_LIMIT,
  MAX_PUSH_RECORDS,
  MAX_RECORD_SIZE,
} from '../ceilings.js';
import { duration, size } from '../units.js';

const byteSize = (value: string) =>
  size()
    .prefault(value)
    .refine((bytes) => bytes > 0, 'must be greater than zero');

const count = (value: number) => z.number().int().min(1).default(value);

export const limitsSchema = z
  .object({
    max_request_body: byteSize('2M'),
    max_record_size: byteSize('64K').pipe(z.number().max(MAX_RECORD_SIZE)),
    max_records_per_push: count(500).pipe(z.number().max(MAX_PUSH_RECORDS)),
    max_pull_page: count(500).pipe(z.number().max(MAX_PULL_LIMIT)),
    max_ephemeral_size: byteSize('1K'),
    max_spaces_per_user: count(500),
    max_contacts_per_user: count(2000),
    max_members_per_space: count(MAX_MEMBERS_PER_SPACE).pipe(z.number().max(MAX_MEMBERS_PER_SPACE)),
    inbox_message_ttl: duration()
      .prefault('7d')
      .refine((ms) => ms > 0, 'must be greater than zero'),
    max_inbox_message_size: byteSize('64K'),
    max_inbox_messages_per_device: count(1000),
    max_monthly_active_users: z.number().int().min(1).nullable().default(null),
    mau_trial_days: z.number().int().min(0).default(0),
    mau_stats_only: z.boolean().default(false),
    mau_reserved_emails: z.array(z.string().min(1)).default([]),
  })
  .strict()
  .prefault({});

export type LimitsConfig = z.infer<typeof limitsSchema>;

export const secretPaths: readonly string[] = [];
