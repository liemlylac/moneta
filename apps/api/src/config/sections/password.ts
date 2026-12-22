import { z } from 'zod';
import { duration } from '../units.js';

const policy = z
  .object({
    minimum_length: z.number().int().min(1).default(10),
    require_digit: z.boolean().default(false),
    require_symbol: z.boolean().default(false),
    require_lowercase: z.boolean().default(false),
    require_uppercase: z.boolean().default(false),
  })
  .strict()
  .prefault({});

const reset = z
  .object({
    enabled: z.boolean().default(true),
    token_lifetime: duration()
      .prefault('1h')
      .refine((ms) => ms > 0, 'must be greater than zero'),
  })
  .strict()
  .prefault({});

export const passwordSchema = z
  .object({
    enabled: z.boolean().default(true),
    opaque_server_setup_path: z.string().min(1).default('/data/opaque.key'),
    policy,
    reset,
  })
  .strict()
  .prefault({});

export type PasswordConfig = z.infer<typeof passwordSchema>;

// opaque_server_setup_path is deliberately absent: the server creates that file, so it stays a path.
export const secretPaths: readonly string[] = [];
