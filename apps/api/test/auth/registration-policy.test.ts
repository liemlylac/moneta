import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AUTH_ENDPOINTS } from '@moneta/protocol';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/index.js';
import {
  checkRegistrationFinish,
  checkRegistrationStart,
  type RegistrationContext,
} from '../../src/auth/registration-policy.js';
import { monetaConfigSchema } from '../../src/config/schema.js';

const validConfig = (registration: object = {}, terms: object = {}, password: object = {}) =>
  monetaConfigSchema.parse({
    server: { server_name: 'example.test' },
    storage: { driver: 'memory' },
    registration: {
      enabled: true,
      requires_email_verification: false,
      hide_email_in_use: false,
      ...registration,
    },
    password,
    email: { from: 'Moneta <noreply@example.test>' },
    terms,
  });

const request = (changes: object = {}) => ({
  email: 'person@example.test',
  registrationRequest: Buffer.alloc(32).toString('base64url'),
  ...changes,
});

describe('registration policy', () => {
  it('allows the supported mode and returns canonical shared DTO context', () => {
    const dto = AUTH_ENDPOINTS.find((item) => item.id === 'auth.registerStart')?.body;
    expect(dto?.safeParse(request()).success).toBe(true);
    expect(checkRegistrationStart(validConfig(), request())).toEqual({
      allowed: true,
      context: { email: 'person@example.test', termsAccepted: undefined },
    });
  });

  it.each<[string, object, object?]>([
    ['registration disabled', { enabled: false }],
    ['password disabled', {}, { enabled: false }],
    ['email verification required', { requires_email_verification: true }],
    ['address hiding enabled', { requires_email_verification: true, hide_email_in_use: true }],
    ['registration token required', { requires_token: true }],
    ['captcha enabled', { captcha: { provider: 'hcaptcha', site_key: 'public-site-key' } }],
    ['attestation enabled', { attestation: 'signal' }],
  ])('denies %s', (_label, registration = {}, password = {}) => {
    expect(checkRegistrationStart(validConfig(registration, {}, password), request())).toEqual({
      allowed: false,
      code: 'forbidden',
    });
  });

  it('denies malformed or noncanonical protocol requests', () => {
    expect(
      checkRegistrationStart(validConfig(), request({ email: ' Person@example.test ' })),
    ).toEqual({
      allowed: false,
      code: 'forbidden',
    });
    expect(checkRegistrationStart(validConfig(), { email: 'person@example.test' })).toEqual({
      allowed: false,
      code: 'forbidden',
    });
  });

  it('matches any configured allowed email pattern', () => {
    const config = validConfig({
      allowed_emails: ['^.*@company\\.test$', '^person@other\\.test$'],
    });
    expect(checkRegistrationStart(config, request({ email: 'person@other.test' })).allowed).toBe(
      true,
    );
    expect(checkRegistrationStart(config, request()).allowed).toBe(false);
  });

  it('requires explicit terms acceptance at start and finish', () => {
    const config = validConfig({}, { require_at_registration: true });
    expect(checkRegistrationStart(config, request()).allowed).toBe(false);
    const accepted = checkRegistrationStart(config, request({ termsAccepted: true }));
    expect(accepted.allowed).toBe(true);
    if (accepted.allowed) {
      expect(checkRegistrationFinish(config, accepted.context).allowed).toBe(true);
      expect(
        checkRegistrationFinish(config, { ...accepted.context, termsAccepted: false }).allowed,
      ).toBe(false);
    }
  });

  it('rechecks current mode and email policy at finish', () => {
    const context: RegistrationContext = { email: 'person@example.test', termsAccepted: undefined };
    expect(checkRegistrationFinish(validConfig(), context).allowed).toBe(true);
    expect(
      checkRegistrationFinish(validConfig({ allowed_emails: ['^.*@company\\.test$'] }), context),
    ).toEqual({ allowed: false, code: 'forbidden' });
    expect(
      checkRegistrationFinish(validConfig({ requires_email_verification: true }), context),
    ).toEqual({ allowed: false, code: 'forbidden' });
  });

  it('blocks parsed YAML modes before downstream account or token work', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'registration-policy-'));
    try {
      const path = join(dir, 'moneta.yaml');
      await writeFile(
        path,
        'server:\n  server_name: example.test\nstorage:\n  driver: memory\nregistration:\n  enabled: true\n  requires_email_verification: false\n  hide_email_in_use: false\n  captcha:\n    provider: turnstile\n    site_key: public-site-key\n',
      );
      const config = await loadConfig([path]);
      let accountsCreated = 0;
      let tokensIssued = 0;
      const result = checkRegistrationStart(config, request());
      if (result.allowed) {
        accountsCreated += 1;
        tokensIssued += 1;
      }
      expect(result).toEqual({ allowed: false, code: 'forbidden' });
      expect(accountsCreated).toBe(0);
      expect(tokensIssued).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
