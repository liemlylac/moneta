import { z } from 'zod';
import { size } from '../units.js';
import { interval } from './presence.js';

const bytes = () => size().refine((value) => value > 0, 'must be greater than zero');

const s3 = z
  .object({
    endpoint: z
      .string()
      .refine(
        (url) => URL.canParse(url) && ['http:', 'https:'].includes(new URL(url).protocol),
        'expected an http: or https: URL',
      ),
    bucket: z.string().min(1),
    region: z.string().min(1),
    // Optional: the documented full example has no credentials.
    access_key_id: z.string().min(1).nullable().default(null),
    secret_access_key: z.string().min(1).nullable().default(null),
    force_path_style: z.boolean().default(false),
  })
  .strict();

export const mediaSchema = z
  .object({
    driver: z.enum(['local', 's3']).default('local'),
    local: z
      .object({ path: z.string().min(1).default('/data/media') })
      .strict()
      .prefault({}),
    s3: s3.optional(),
    presign_lifetime: interval('5m'),
    max_upload_size: bytes().prefault('50M'),
    quota_per_user: bytes().nullable().prefault('1G'),
    upload_limits: z
      .array(z.object({ period: interval('1d'), max_size: bytes() }).strict())
      .default([]),
    max_pending_uploads: z.number().int().min(1).default(5),
    unused_upload_expiry: interval('24h'),
    download_rate: z
      .object({ per_second: bytes(), burst: bytes() })
      .strict()
      .nullable()
      .default(null),
  })
  .strict()
  .superRefine((media, ctx) => {
    if (media.driver === 's3' && media.s3 === undefined) {
      ctx.addIssue({ code: 'custom', path: ['s3'], message: 'required when driver is s3' });
    }
  })
  .prefault({});

export type MediaConfig = z.infer<typeof mediaSchema>;

export const secretPaths: readonly string[] = ['media.s3.secret_access_key'];
