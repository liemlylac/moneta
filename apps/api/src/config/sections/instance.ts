import { z } from 'zod';
import { duration, ipAddress } from '../units.js';

const logLevel = z.enum(['debug', 'info', 'warn', 'error']);

const listen = z
  .object({
    port: z.number().int().min(1).max(65535).default(8080),
    bind: z.array(ipAddress()).min(1).default(['0.0.0.0']),
    path: z.string().min(1).nullable().default(null),
    // A string, because YAML 1.2 reads an unquoted 0660 as the decimal number 660.
    mode: z
      .string()
      .regex(/^0?[0-7]{3}$/, 'expected a quoted octal mode such as "0660"')
      .default('0660'),
  })
  .strict();

export const instanceSchema = z
  .object({
    name: z.string().min(1).default('main'),
    roles: z
      .array(
        z.enum([
          'all',
          'generic',
          'sync',
          'messages',
          'realtime',
          'media',
          'keys',
          'background',
          'federation_reader',
          'federation_sender',
        ]),
      )
      .min(1)
      .default(['all']),
    listen: listen.prefault({}),
    heartbeat_interval: duration()
      .prefault('10s')
      .refine((ms) => ms > 0, 'must be greater than zero'),
    logging: z
      .object({
        level: logLevel.optional(),
        format: z.enum(['json', 'text']).optional(),
        modules: z.record(z.string(), logLevel).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .prefault({});

export type InstanceConfig = z.infer<typeof instanceSchema>;

export const secretPaths: readonly string[] = [];
