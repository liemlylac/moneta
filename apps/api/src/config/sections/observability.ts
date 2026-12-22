import { z } from 'zod';
import { ipAddress } from '../units.js';

const logLevel = z.enum(['debug', 'info', 'warn', 'error']);

const httpUrl = z
  .string()
  .refine(
    (url) => URL.canParse(url) && ['http:', 'https:'].includes(new URL(url).protocol),
    'expected an http: or https: URL',
  );

export const observabilitySchema = z
  .object({
    logging: z
      .object({
        level: logLevel.default('info'),
        format: z.enum(['json', 'text']).default('json'),
        modules: z.record(z.string(), logLevel).default({}),
      })
      .strict()
      .prefault({}),
    metrics: z
      .object({
        enabled: z.boolean().default(false),
        listen: z
          .object({
            port: z.number().int().min(1).max(65535).default(9090),
            bind: ipAddress().default('127.0.0.1'),
          })
          .strict()
          .prefault({}),
      })
      .strict()
      .prefault({}),
    tracing: z
      .object({
        enabled: z.boolean().default(false),
        endpoint: httpUrl.nullable().default(null),
        sample_rate: z.number().min(0).max(1).default(0.01),
      })
      .strict()
      .prefault({}),
    // Accepted but read by nothing until error reporting is wired.
    error_reporting: z
      .object({
        dsn: httpUrl.nullable().default(null),
        environment: z.string().min(1).nullable().default(null),
      })
      .strict()
      .prefault({}),
  })
  .strict()
  .prefault({});

export type ObservabilityConfig = z.infer<typeof observabilitySchema>;

export const secretPaths: readonly string[] = [];
