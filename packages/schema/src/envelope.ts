import { z } from 'zod';

/**
 * The plaintext part the server can see. Maps 1-to-1 onto the `records` table.
 * Adding any financial field here violates INVARIANT #1 in CLAUDE.md.
 */
export const Envelope = z.object({
  recordId: z.string().uuid(),
  walletId: z.string().uuid(),
  seq: z.number().int().nullable(),
  keyVersion: z.number().int().positive(),
  schemaVersion: z.number().int().positive(),
  nonce: z.string(),
  ciphertext: z.string(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
  deviceId: z.string().uuid(),
});

export type Envelope = z.infer<typeof Envelope>;
