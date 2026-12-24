import { MAX_MEMBERS } from '@moneta/crypto';
import { describe, expect, it } from 'vitest';
import { MAX_DEVICES_PER_USER, MAX_MEMBERS_PER_SPACE } from '../../src/config/ceilings.js';
import { configErrorFromZod } from '../../src/config/errors.js';
import { monetaConfigSchema } from '../../src/config/schema.js';

const base = {
  server: { server_name: 'example.com' },
  storage: { driver: 'memory' },
  email: { from: 'noreply@example.com' },
};

function issues(input: object) {
  const result = monetaConfigSchema.safeParse({ ...base, ...input });
  return result.success ? [] : configErrorFromZod(result.error).issues;
}
const keys = (input: object) => issues(input).map((issue) => issue.key);

describe('protocol caps', () => {
  it('are 5 devices and 6 members, and the defaults', () => {
    expect([MAX_DEVICES_PER_USER, MAX_MEMBERS_PER_SPACE, MAX_MEMBERS]).toEqual([5, 6, 6]);
    const { sessions, limits } = monetaConfigSchema.parse(base);
    expect([sessions.max_devices_per_user, limits.max_members_per_space]).toEqual([5, 6]);
  });

  it.each([
    ['sessions', 'max_devices_per_user', 5],
    ['limits', 'max_members_per_space', 6],
  ])('%s.%s may be lowered, never raised', (section, key, cap) => {
    for (const value of [1, cap - 1, cap])
      expect(keys({ [section]: { [key]: value } })).toEqual([]);
    for (const value of [cap + 1, 0, 1.5, null])
      expect(keys({ [section]: { [key]: value } })).toEqual([`${section}.${key}`]);
  });
});

describe('inbox limits', () => {
  it('have the documented defaults', () => {
    expect(monetaConfigSchema.parse(base).limits).toMatchObject({
      inbox_message_ttl: 7 * 86_400_000,
      max_inbox_message_size: 65_536,
      max_inbox_messages_per_device: 1000,
    });
  });

  it.each([
    ['inbox_message_ttl', '1h', 3_600_000, ['0s', '7', 'infinity', 7]],
    ['max_inbox_message_size', '1K', 1024, ['0K', '64', 65_536]],
    ['max_inbox_messages_per_device', 1, 1, [0, 1.5, '1000']],
  ])('%s accepts %s and rejects bad values', (key, good, parsed, bad) => {
    const config = monetaConfigSchema.parse({ ...base, limits: { [key]: good } });
    expect(config.limits).toMatchObject({ [key]: parsed });
    for (const value of bad) expect(keys({ limits: { [key]: value } })).toEqual([`limits.${key}`]);
  });
});

describe('hidden email addresses', () => {
  const registration = (enabled: boolean, hide: boolean, verify: boolean) => ({
    registration: { enabled, hide_email_in_use: hide, requires_email_verification: verify },
  });

  it('are refused without email verification, naming both keys', () => {
    const [issue, ...rest] = issues(registration(true, true, false));
    expect(rest).toEqual([]);
    expect(issue?.key).toBe('registration.hide_email_in_use');
    expect(issue?.reason).toContain('registration.requires_email_verification');
  });

  it.each([
    [true, true, true],
    [true, false, true],
    [true, false, false],
    [false, true, false],
  ])('allow enabled %s, hidden %s, verified %s', (enabled, hide, verify) => {
    expect(keys(registration(enabled, hide, verify))).toEqual([]);
  });

  it('do not concern a server without email sign-up', () => {
    const password = { enabled: false };
    expect(keys({ ...registration(true, true, false), password })).toEqual([]);
  });
});
