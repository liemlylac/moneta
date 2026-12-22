import { z } from 'zod';

export const escrowSchema = z
  .object({
    enabled: z.boolean().default(true),
    max_password_attempts: z.number().int().min(1).max(100).default(10),
    password_min_length: z.number().int().min(8).default(8),
  })
  .strict()
  .prefault({});

export type EscrowConfig = z.infer<typeof escrowSchema>;

export const secretPaths: readonly string[] = [];
