import { RESERVED_USERNAMES, USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH } from '@moneta/schema';
import { z } from 'zod';
import { duration } from '../units.js';

// The config may narrow the protocol's username lengths, never widen them.
const length = z.number().int().min(USERNAME_MIN_LENGTH).max(USERNAME_MAX_LENGTH);

// `*` matches any run of characters, so an entry of only `*` would reserve every name.
const reservedName = z
  .string()
  .regex(/^[a-z0-9._*-]+$/, 'expected only a-z, 0-9, ".", "_", "-" and "*"')
  .refine((name) => !/^\*+$/.test(name), 'must not reserve every name');

export const usernamesSchema = z
  .object({
    enabled: z.boolean().default(true),
    min_length: length.default(USERNAME_MIN_LENGTH),
    max_length: length.default(USERNAME_MAX_LENGTH),
    reserved: z
      .array(reservedName)
      .default([])
      .transform((extra) => [...new Set([...RESERVED_USERNAMES, ...extra])]),
    release_cooldown: duration().prefault('30d'),
    allow_change: z.boolean().default(true),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.min_length <= value.max_length) return;
    ctx.addIssue({ code: 'custom', path: ['min_length'], message: 'must not exceed max_length' });
  })
  .prefault({});

export type UsernamesConfig = z.infer<typeof usernamesSchema>;

export const secretPaths: readonly string[] = [];
