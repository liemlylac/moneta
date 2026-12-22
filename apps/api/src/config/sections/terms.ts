import { z } from 'zod';

const document = z
  .object({
    name: z.string().min(1),
    url: z.url({ protocol: /^https$/, error: 'expected an https: URL' }),
  })
  .strict();

export const termsSchema = z
  .object({
    require_at_registration: z.boolean().default(false),
    version: z.string().min(1).nullable().default(null),
    documents: z.array(document).default([]),
    block_until_accepted: z.boolean().default(false),
  })
  .strict()
  .prefault({});

export type TermsConfig = z.infer<typeof termsSchema>;

export const secretPaths: readonly string[] = [];
