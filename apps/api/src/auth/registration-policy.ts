import { AUTH_ENDPOINTS } from '@moneta/protocol';
import type { MonetaConfig } from '../config/schema.js';

export type RegistrationContext = {
  email: string;
  termsAccepted: boolean | undefined;
};

export type RegistrationPolicyResult =
  { allowed: true; context: RegistrationContext } | { allowed: false; code: 'forbidden' };

const registerStartBody = (() => {
  const body = AUTH_ENDPOINTS.find((item) => item.id === 'auth.registerStart')?.body;
  if (!body) throw new Error('auth.registerStart request schema is required');
  return body;
})();

function supported(config: MonetaConfig): boolean {
  return (
    config.registration.enabled &&
    config.password.enabled &&
    !config.registration.requires_token &&
    !config.registration.requires_email_verification &&
    !config.registration.hide_email_in_use &&
    config.registration.captcha.provider === 'none' &&
    config.registration.attestation === 'off'
  );
}

function allowedEmail(config: MonetaConfig, email: string): boolean {
  return (
    config.registration.allowed_emails.length === 0 ||
    config.registration.allowed_emails.some((pattern) => new RegExp(pattern).test(email))
  );
}

function allowedTerms(config: MonetaConfig, accepted: boolean | undefined): boolean {
  return !config.terms.require_at_registration || accepted === true;
}

export function checkRegistrationStart(
  config: MonetaConfig,
  request: unknown,
): RegistrationPolicyResult {
  const parsed = registerStartBody.safeParse(request);
  if (!parsed.success || !supported(config)) return { allowed: false, code: 'forbidden' };
  const context = { email: parsed.data.email, termsAccepted: parsed.data.termsAccepted };
  if (!allowedEmail(config, context.email) || !allowedTerms(config, context.termsAccepted)) {
    return { allowed: false, code: 'forbidden' };
  }
  return { allowed: true, context };
}

export function checkRegistrationFinish(
  config: MonetaConfig,
  context: RegistrationContext,
): RegistrationPolicyResult {
  if (
    !supported(config) ||
    !allowedEmail(config, context.email) ||
    !allowedTerms(config, context.termsAccepted)
  ) {
    return { allowed: false, code: 'forbidden' };
  }
  return { allowed: true, context };
}
