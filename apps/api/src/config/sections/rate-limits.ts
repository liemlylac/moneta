import { z } from 'zod';
import { cidr, duration } from '../units.js';

const bucket = (perSecond: number, burstCount: number) =>
  z
    .object({
      per_second: z.number().positive().default(perSecond),
      burst_count: z.number().int().min(1).default(burstCount),
    })
    .strict()
    .prefault({});

// Every member of a group has a default, which the generic shape cannot express.
const group = <T extends z.core.$ZodShape>(shape: T) =>
  z.strictObject(shape).prefault({} as z.input<z.ZodObject<T, z.core.$strict>>);

const count = (value: number) => z.number().int().min(1).default(value);

export const rateLimitsSchema = z
  .object({
    global: group({ per_ip: bucket(20, 100), per_user: bucket(20, 100) }),
    registration: bucket(0.17, 3),
    registration_token_validity: bucket(0.1, 5),
    login: group({
      address: bucket(0.003, 5),
      account: bucket(0.003, 5),
      failed_attempts: bucket(0.17, 3),
    }),
    email_validation: bucket(0.003, 5),
    password_reset: bucket(0.003, 3),
    escrow_password_check: bucket(0.003, 3),
    sync_push: bucket(5, 50),
    sync_pull: bucket(10, 100),
    messages_send: bucket(1, 20),
    space_creation: bucket(0.016, 10),
    invites: group({
      per_issuer: bucket(0.3, 10),
      per_receiver: bucket(0.003, 5),
      per_space: bucket(0.3, 10),
    }),
    contact_requests: group({ per_sender: bucket(0.01, 10), per_receiver: bucket(0.003, 5) }),
    username_lookup: bucket(0.1, 20),
    key_queries: bucket(1, 50),
    media_create: bucket(10, 50),
    ephemeral_events: bucket(1, 5),
    presence_updates: bucket(0.1, 1),
    realtime_connections: bucket(0.1, 5),
    reports: bucket(1, 5),
    federation: group({
      window_size: duration()
        .prefault('1s')
        .refine((ms) => ms > 0, 'must be greater than zero'),
      sleep_limit: count(10),
      sleep_delay: duration().prefault('500ms'),
      reject_limit: count(50),
      concurrent: count(3),
    }),
    exempt_ips: z.array(cidr()).default([]),
    exempt_users: z.array(z.string().min(1)).default([]),
  })
  .strict()
  .prefault({});

export type RateLimitsConfig = z.infer<typeof rateLimitsSchema>;

export const secretPaths: readonly string[] = [];
