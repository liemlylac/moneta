import { z } from 'zod';
import { duration } from '../units.js';

export const emailSchema = z
  .object({
    smtp_host: z.string().min(1).optional(),
    smtp_port: z.number().int().min(1).max(65535).optional(),
    smtp_user: z.string().min(1).nullable().optional(),
    smtp_password: z.string().min(1).nullable().optional(),
    force_tls: z.boolean().optional(),
    require_transport_security: z.boolean().optional(),
    tls_name: z.string().min(1).optional(),
    from: z.string().min(1).nullable().optional(),
    app_name: z.string().min(1).optional(),
    validation_token_lifetime: duration()
      .refine((ms) => ms > 0, 'must be greater than zero')
      .optional(),
    templates_dir: z.string().min(1).nullable().optional(),
    security_notices: z.boolean().optional(),
  })
  .strict()
  // Before the defaults, so that only keys the operator wrote make `from` required.
  .superRefine(({ from, ...others }, ctx) => {
    if (from != null || Object.values(others).every((value) => value == null)) return;
    ctx.addIssue({ code: 'custom', path: ['from'], message: 'required to send email' });
  })
  .transform((email) => {
    const smtp_host = email.smtp_host ?? 'localhost';
    const force_tls = email.force_tls ?? false;
    return {
      smtp_host,
      smtp_port: email.smtp_port ?? (force_tls ? 465 : 25),
      smtp_user: email.smtp_user ?? null,
      smtp_password: email.smtp_password ?? null,
      force_tls,
      require_transport_security: email.require_transport_security ?? true,
      tls_name: email.tls_name ?? smtp_host,
      from: email.from ?? null,
      app_name: email.app_name ?? 'Moneta',
      validation_token_lifetime: email.validation_token_lifetime ?? 3_600_000,
      templates_dir: email.templates_dir ?? null,
      security_notices: email.security_notices ?? true,
    };
  })
  .prefault({});

export type EmailConfig = z.infer<typeof emailSchema>;

export const secretPaths: readonly string[] = ['email.smtp_password'];
