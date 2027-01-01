import { dsnFromString, getEnvelopeEndpointWithUrlEncodedAuth } from '@sentry/core';
import type { MonetaConfig } from '../config/schema.js';
import type { OutboundConfig } from '../config/sections/outbound.js';
import { canonicalHost } from '../config/sections/server.js';

const CAPTCHA_VERIFY_URLS = {
  hcaptcha: 'https://api.hcaptcha.com/siteverify',
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  recaptcha: 'https://www.google.com/recaptcha/api/siteverify',
} as const;

function endpointHost(endpoint: string): string {
  const host = canonicalHost(new URL(endpoint).host);
  if (host === null) throw new RangeError('Invalid outbound provider host');
  return host;
}

export function errorReportingEndpoint(dsn: string | null): URL | null {
  if (dsn === null) return null;
  if (!/^https:\/\/\w+(?::\w+)?@[\w.-]+(?::\d+)?\/\d+$/i.test(dsn)) {
    throw new RangeError('Invalid error reporting DSN');
  }
  const parsed = dsnFromString(dsn);
  if (!parsed) throw new RangeError('Invalid error reporting DSN');
  return new URL(getEnvelopeEndpointWithUrlEncodedAuth(parsed));
}

export function withDerivedHosts(
  config: Pick<MonetaConfig, 'outbound' | 'sso' | 'registration'> &
    Partial<Pick<MonetaConfig, 'observability'>>,
): OutboundConfig {
  const { outbound, sso, registration } = config;
  const ssoHosts = new Set(outbound.sso.allow);
  const captchaHosts = new Set(outbound.captcha.allow);
  if (sso.native.google.enabled) ssoHosts.add('www.googleapis.com');
  if (sso.native.apple.enabled) ssoHosts.add('appleid.apple.com');
  for (const provider of sso.browser_providers) {
    ssoHosts.add(endpointHost(provider.issuer));
    if (provider.discover) continue;
    for (const endpoint of [
      provider.authorization_endpoint,
      provider.token_endpoint,
      provider.jwks_uri,
    ]) {
      if (endpoint !== undefined) ssoHosts.add(endpointHost(endpoint));
    }
  }

  const captcha = registration.captcha;
  if (captcha.provider !== 'none') {
    captchaHosts.add(endpointHost(captcha.verify_url ?? CAPTCHA_VERIFY_URLS[captcha.provider]));
  }

  const errorHosts = new Set(outbound.error_reporting.allow);
  const endpoint = errorReportingEndpoint(config.observability?.error_reporting.dsn ?? null);
  if (endpoint) errorHosts.add(endpointHost(endpoint.href));

  return {
    ...outbound,
    error_reporting: { ...outbound.error_reporting, allow: [...errorHosts] },
    sso: { ...outbound.sso, allow: [...ssoHosts] },
    captcha: { ...outbound.captcha, allow: [...captchaHosts] },
  };
}
