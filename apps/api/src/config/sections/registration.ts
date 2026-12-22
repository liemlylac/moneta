import { z } from 'zod';

const isRegExp = (source: string) => {
  try {
    new RegExp(source);
    return true;
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
};

const captcha = z
  .object({
    provider: z.enum(['none', 'hcaptcha', 'turnstile', 'recaptcha']).default('none'),
    site_key: z.string().min(1).nullable().default(null),
    secret: z.string().min(1).nullable().default(null),
    verify_url: z
      .url({ protocol: /^https$/, error: 'expected an https: URL' })
      .nullable()
      .default(null),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.provider === 'none' || value.site_key !== null) return;
    ctx.addIssue({
      code: 'custom',
      path: ['site_key'],
      message: 'required with a captcha provider',
    });
  })
  .prefault({});

export const registrationSchema = z
  .object({
    enabled: z.boolean().default(false),
    requires_token: z.boolean().default(false),
    requires_email_verification: z.boolean().default(true),
    allowed_emails: z
      .array(z.string().min(1).refine(isRegExp, 'expected a regular expression'))
      .default([]),
    sso_registration: z.boolean().default(true),
    captcha,
    attestation: z.enum(['off', 'signal']).default('off'),
    shared_secret: z.string().min(1).nullable().default(null),
    hide_email_in_use: z.boolean().default(true),
  })
  .strict()
  .prefault({});

export type RegistrationConfig = z.infer<typeof registrationSchema>;

export const secretPaths: readonly string[] = [
  'registration.shared_secret',
  'registration.captcha.secret',
];
