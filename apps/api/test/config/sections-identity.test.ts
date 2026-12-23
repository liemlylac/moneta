import { RESERVED_USERNAMES } from '@moneta/schema';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { configErrorFromZod } from '../../src/config/errors.js';
import * as email from '../../src/config/sections/email.js';
import * as escrow from '../../src/config/sections/escrow.js';
import * as password from '../../src/config/sections/password.js';
import * as registration from '../../src/config/sections/registration.js';
import * as sessions from '../../src/config/sections/sessions.js';
import * as sso from '../../src/config/sections/sso.js';
import * as terms from '../../src/config/sections/terms.js';
import * as usernames from '../../src/config/sections/usernames.js';

function failingKeys(schema: z.ZodType, input: unknown): string[] {
  const result = schema.safeParse(input);
  if (result.success) return [];
  return configErrorFromZod(result.error).issues.map((i) => i.key);
}

const DAY = 86_400_000;

const provider = {
  id: 'keycloak',
  name: 'Keycloak',
  issuer: 'https://id.example.com/realms/a',
  client_id: 'moneta',
  client_secret: 'secret',
};
const endpoints = {
  authorization_endpoint: 'https://id.example.com/auth',
  token_endpoint: 'https://id.example.com/token',
  jwks_uri: 'https://id.example.com/certs',
};

const sections = {
  registration: registration.registrationSchema,
  usernames: usernames.usernamesSchema,
  password: password.passwordSchema,
  sessions: sessions.sessionsSchema,
  sso: sso.ssoSchema,
  escrow: escrow.escrowSchema,
  terms: terms.termsSchema,
  email: email.emailSchema,
};

const one = (extra: object) => ({ browser_providers: [{ ...provider, ...extra }] });

const from = 'Moneta <noreply@example.com>';

describe('every section', () => {
  it.each(Object.entries(sections))('%s is optional and strict', (_, schema) => {
    expect(schema.parse(undefined)).toEqual(schema.parse({}));
    expect(failingKeys(schema, { nope: 1 })).toEqual(['nope']);
  });

  it('declares its secrets', () => {
    expect([registration, sso, email].flatMap((s) => s.secretPaths)).toEqual([
      'registration.shared_secret',
      'registration.captcha.secret',
      'sso.browser_providers[].client_secret',
      'email.smtp_password',
    ]);
    expect([usernames, password, sessions, escrow, terms].flatMap((s) => s.secretPaths)).toEqual(
      [],
    );
  });
});

describe('registration', () => {
  const schema = registration.registrationSchema;

  it('fills the documented defaults', () => {
    expect(schema.parse({})).toEqual({
      enabled: false,
      requires_token: false,
      requires_email_verification: true,
      allowed_emails: [],
      sso_registration: true,
      captcha: { provider: 'none', site_key: null, secret: null, verify_url: null },
      attestation: 'off',
      shared_secret: null,
      hide_email_in_use: true,
    });
  });

  it('accepts an email pattern and a configured captcha', () => {
    const captcha = { provider: 'turnstile', site_key: 'k', verify_url: 'https://x.test' };
    const input = { allowed_emails: ['^.*@company\\.com$'], captcha };
    expect(schema.parse(input)).toMatchObject(input);
  });
});

describe('usernames', () => {
  const schema = usernames.usernamesSchema;

  it('fills the documented defaults', () => {
    expect(schema.parse({})).toEqual({
      enabled: true,
      min_length: 3,
      max_length: 32,
      reserved: [...RESERVED_USERNAMES],
      release_cooldown: 30 * DAY,
      allow_change: true,
    });
  });

  it('adds reserved names to the built-in list', () => {
    const { reserved } = schema.parse({ reserved: ['bank*', 'admin'] });
    expect(reserved).toEqual([...RESERVED_USERNAMES, 'bank*']);
  });

  it.each(['admin*', '*bank*', 'a.b_c-9'])('accepts the reserved entry %j', (name) => {
    expect(schema.parse({ reserved: [name] }).reserved).toContain(name);
  });

  it.each(['Admin', '*', '**', '', 'ad min', 'admin?'])('rejects the reserved entry %j', (name) => {
    expect(failingKeys(schema, { reserved: [name] })).toEqual(['reserved.0']);
  });
});

describe('password', () => {
  const schema = password.passwordSchema;

  it('fills the documented defaults', () => {
    expect(schema.parse({})).toEqual({
      enabled: true,
      opaque_server_setup_path: '/data/opaque.key',
      policy: {
        minimum_length: 10,
        require_digit: false,
        require_symbol: false,
        require_lowercase: false,
        require_uppercase: false,
      },
      reset: { enabled: true, token_lifetime: 3_600_000 },
    });
  });
});

describe('sessions', () => {
  const schema = sessions.sessionsSchema;

  it('fills the documented defaults', () => {
    expect(schema.parse({})).toEqual({
      access_token_lifetime: 600_000,
      refresh_token_idle_lifetime: 90 * DAY,
      session_lifetime: Infinity,
      max_devices_per_user: 5,
      delete_stale_devices_after: null,
      dpop: { nonce_lifetime: 300_000, max_clock_skew: 60_000 },
      websocket_ticket_lifetime: 30_000,
    });
  });

  it('allows infinity for the refresh token and a stale device age', () => {
    const input = { refresh_token_idle_lifetime: 'infinity', delete_stale_devices_after: '1d' };
    const parsed = { refresh_token_idle_lifetime: Infinity, delete_stale_devices_after: DAY };
    expect(schema.parse(input)).toMatchObject(parsed);
  });
});

describe('sso', () => {
  const schema = sso.ssoSchema;

  it('fills the documented defaults', () => {
    const native = { enabled: true, client_ids: [] };
    expect(schema.parse({})).toEqual({
      native: { google: native, apple: native },
      browser_providers: [],
      allowed_client_redirects: [],
    });
    expect(schema.parse(one({})).browser_providers[0]).toEqual({
      ...provider,
      discover: true,
      scopes: ['openid', 'email'],
      pkce: 'always',
    });
  });

  it('accepts manual endpoints and client redirects', () => {
    const input = {
      ...one({ discover: false, ...endpoints }),
      allowed_client_redirects: ['moneta://sso', 'https://app.example.com'],
    };
    expect(schema.parse(input)).toMatchObject(input);
  });

  it('requires every endpoint without discovery', () => {
    expect(failingKeys(schema, one({ discover: false }))).toEqual(
      Object.keys(endpoints).map((key) => `browser_providers.0.${key}`),
    );
  });
});

describe('escrow and terms', () => {
  it('fill the documented defaults', () => {
    const attempts = { max_password_attempts: 10, password_min_length: 8 };
    expect(escrow.escrowSchema.parse({})).toEqual({ enabled: true, ...attempts });
    const accept = { require_at_registration: false, block_until_accepted: false };
    expect(terms.termsSchema.parse({})).toEqual({ ...accept, version: null, documents: [] });
  });
});

describe('email', () => {
  const schema = email.emailSchema;
  it('fills the documented defaults', () => {
    expect(schema.parse({})).toEqual({
      smtp_host: 'localhost',
      smtp_port: 25,
      smtp_user: null,
      smtp_password: null,
      force_tls: false,
      require_transport_security: true,
      tls_name: 'localhost',
      from: null,
      app_name: 'Moneta',
      validation_token_lifetime: 3_600_000,
      templates_dir: null,
      security_notices: true,
    });
  });

  it('derives the port and the certificate name', () => {
    const parsed = schema.parse({ from, smtp_host: 'mail.example.com', force_tls: true });
    expect(parsed).toMatchObject({ smtp_port: 465, tls_name: 'mail.example.com' });
    const given = schema.parse({ from, force_tls: true, smtp_port: 587, tls_name: 'x' });
    expect(given).toMatchObject({ smtp_port: 587, tls_name: 'x' });
  });
});

describe('invalid input', () => {
  it.each([
    ['registration', { captcha: { provider: 'turnstile' } }, 'captcha.site_key'],
    ['registration', { captcha: { verify_url: 'http://x.test' } }, 'captcha.verify_url'],
    ['registration', { allowed_emails: ['('] }, 'allowed_emails.0'],
    ['registration', { shared_secret: '' }, 'shared_secret'],
    ['usernames', { min_length: 2 }, 'min_length'],
    ['usernames', { min_length: 9, max_length: 8 }, 'min_length'],
    ['password', { policy: { minimum_length: 0 } }, 'policy.minimum_length'],
    ['password', { reset: { token_lifetime: '0s' } }, 'reset.token_lifetime'],
    ['sessions', { access_token_lifetime: 'infinity' }, 'access_token_lifetime'],
    ['sessions', { delete_stale_devices_after: 'infinity' }, 'delete_stale_devices_after'],
    ['sessions', { delete_stale_devices_after: '0d' }, 'delete_stale_devices_after'],
    ['sessions', { dpop: { max_clock_skew: '0s' } }, 'dpop.max_clock_skew'],
    ['sessions', { max_devices_per_user: 5 }, 'max_devices_per_user'],
    ['sso', one({ token_endpoint: 'https://x.test' }), 'browser_providers.0.token_endpoint'],
    ['sso', one({ pkce: 'never' }), 'browser_providers.0.pkce'],
    ['sso', one({ issuer: 'http://id.example.com' }), 'browser_providers.0.issuer'],
    ['sso', one({ id: 'a/b' }), 'browser_providers.0.id'],
    ['sso', one({ client_secret: undefined }), 'browser_providers.0.client_secret'],
    ['sso', one({ scopes: [] }), 'browser_providers.0.scopes'],
    ['sso', { browser_providers: [provider, provider] }, 'browser_providers.1.id'],
    ['sso', { allowed_client_redirects: ['app.example.com'] }, 'allowed_client_redirects.0'],
    ['sso', { auto_link_by_email: false }, 'auto_link_by_email'],
    ['escrow', { max_password_attempts: 0 }, 'max_password_attempts'],
    ['escrow', { max_password_attempts: 101 }, 'max_password_attempts'],
    ['escrow', { password_min_length: 7 }, 'password_min_length'],
    ['escrow', { max_pin_attempts: 10 }, 'max_pin_attempts'],
    ['terms', { documents: [{ name: 'Terms' }] }, 'documents.0.url'],
    ['terms', { documents: [{ name: 'Terms', url: 'javascript:alert(1)' }] }, 'documents.0.url'],
    ['terms', { block_until_accepted: 'yes' }, 'block_until_accepted'],
    ['email', { smtp_host: 'mail.example.com' }, 'from'],
    ['email', { from, smtp_port: 0 }, 'smtp_port'],
    ['email', { from, validation_token_lifetime: '0s' }, 'validation_token_lifetime'],
  ] as const)('%s rejects %j', (section, input, key) => {
    expect(failingKeys(sections[section], input)).toEqual([key]);
  });
});
