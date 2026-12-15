import { z } from 'zod';

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 32;

const USERNAME_PATTERN = /^[a-z0-9._-]+$/;

export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  'abuse',
  'admin',
  'administrator',
  'api',
  'billing',
  'help',
  'hostmaster',
  'info',
  'mod',
  'moderator',
  'moneta',
  'no-reply',
  'noreply',
  'null',
  'official',
  'owner',
  'postmaster',
  'root',
  'security',
  'server',
  'staff',
  'support',
  'system',
  'team',
  'undefined',
  'webmaster',
  'www',
]);

// NFKC again after lowercasing: some characters only reach their compatibility form once lowercased.
export function normalizeUsername(raw: string): string {
  return raw.normalize('NFKC').toLowerCase().normalize('NFKC');
}

export const Username = z
  .string()
  .transform(normalizeUsername)
  .pipe(
    z
      .string()
      .min(USERNAME_MIN_LENGTH)
      .max(USERNAME_MAX_LENGTH)
      .regex(USERNAME_PATTERN, 'only a-z, 0-9, ".", "_" and "-" are allowed')
      .refine((name) => !RESERVED_USERNAMES.has(name), 'this username is reserved'),
  );
export type Username = z.output<typeof Username>;

export function formatHandle(username: string, serverName: string): string {
  return `@${Username.parse(username)}:${serverName}`;
}
