import { z } from 'zod';
import { cidr } from '../units.js';

export const adminSchema = z
  .object({
    api_enabled: z.boolean().default(true),
    allowed_ips: z.array(cidr()).default([]),
  })
  .strict()
  .prefault({});

export type AdminConfig = z.infer<typeof adminSchema>;

export const secretPaths: readonly string[] = [];
