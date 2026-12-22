import { z } from 'zod';
import { interval } from './presence.js';

// An unquoted 1.2 in YAML is a number.
const tlsVersion = z.preprocess(
  (value) => (typeof value === 'number' ? String(value) : value),
  z.enum(['1.2', '1.3']).default('1.2'),
);

export const federationSchema = z
  .object({
    client_timeout: interval('60s'),
    retry: z
      .object({
        min_interval: interval('10m'),
        max_interval: interval('1w'),
        multiplier: z.number().min(1).default(2),
      })
      .strict()
      .prefault({}),
    tls: z
      .object({
        minimum_version: tlsVersion,
        custom_ca_files: z.array(z.string().min(1)).default([]),
      })
      .strict()
      .prefault({}),
    allow_username_lookup: z.boolean().default(true),
  })
  .strict()
  .prefault({});

export type FederationConfig = z.infer<typeof federationSchema>;

export const secretPaths: readonly string[] = [];
