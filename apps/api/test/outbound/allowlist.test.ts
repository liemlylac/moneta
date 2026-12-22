import { describe, expect, it } from 'vitest';
import { outboundSchema } from '../../src/config/sections/outbound.js';
import { registrationSchema } from '../../src/config/sections/registration.js';
import { ssoSchema } from '../../src/config/sections/sso.js';
import {
  compileAllowList,
  OutboundPolicy,
  UnknownPurposeError,
} from '../../src/outbound/allowlist.js';
import { withDerivedHosts } from '../../src/outbound/purposes.js';

describe('compileAllowList', () => {
  it.each([
    [['Example.COM'], 'https://EXAMPLE.com:443', 'Example.COM'],
    [['*.example.com'], 'https://a.b.example.com', '*.example.com'],
    [['Bücher.example:8448'], 'https://xn--bcher-kva.example:8448', 'Bücher.example:8448'],
    [['*'], 'https://anything.example', '*'],
    [['8.8.8.8'], 'https://8.8.8.8', '8.8.8.8'],
    [['*'], 'https://[2606:4700::1111]', '*'],
  ] as const)('matches %j against %s', (entries, url, entry) => {
    const parsed = new URL(url);
    expect(compileAllowList(entries)(parsed)).toMatchObject({ ok: true, entry });
  });
  it.each([
    [['*.example.com'], 'https://example.com', 'host_not_allowed'],
    [['*.example.com'], 'https://evilexample.com', 'host_not_allowed'],
    [['*.example.com'], 'https://a.example.com.evil.com', 'host_not_allowed'],
    [['example.com'], 'https://8.8.8.8', 'host_not_allowed'],
    [['*.example.com'], 'https://[2606:4700::1111]', 'host_not_allowed'],
    [['*'], 'https://example.com.', 'host_not_allowed'],
    [['example.com'], 'https://example.com:8448', 'port'],
    [['*'], 'https://example.com:8448', 'port'],
    [[], 'https://example.com', 'purpose_disabled'],
  ] as const)('rejects %j against %s', (entries, url, reason) => {
    expect(compileAllowList(entries)(new URL(url))).toEqual({ ok: false, reason });
  });
  it.each(['example.com.', '*.example.com.', '*.8.8.8.8', 'host:65536', 'https://example.com'])(
    'rejects invalid configured entry %s',
    (entry) => {
      expect(() => compileAllowList([entry])).toThrow(RangeError);
    },
  );
});

describe('OutboundPolicy', () => {
  const policy = new OutboundPolicy(
    outboundSchema.parse({
      pusher: { allow: ['*.example.com', '10.1.2.3'], allow_private_networks: ['10.0.0.0/8'] },
      blocked_ip_ranges: ['8.8.8.8/32'],
    }),
  );
  it.each([
    ['http://a.example.com', 'scheme'],
    ['malformed', 'scheme'],
    ['https://user:pw@a.example.com', 'credentials_in_url'],
    [new URL('https://user:pw@a.example.com'), 'credentials_in_url'],
    ['https://@a.example.com', 'credentials_in_url'],
    ['https://a.example.com/#part', 'fragment'],
    ['https://a.example.com/#', 'fragment'],
  ])('refuses %s', (url, reason) => {
    expect(policy.check('pusher', url)).toEqual({ ok: false, reason });
  });
  it('uses the requested purpose and carries the matched entry', () => {
    const url = new URL('https://a.example.com/?q=%23');
    const result = { ok: true, host: 'a.example.com', port: 443, entry: '*.example.com' };
    expect(policy.check('pusher', url)).toEqual(result);
    expect(policy.check('federation', url)).toEqual({ ok: false, reason: 'purpose_disabled' });
    expect(() => policy.check('constructor', url)).toThrow(UnknownPurposeError);
  });
  it('limits CIDR exceptions to their purpose and applies operator ranges', () => {
    expect(policy.isBlockedAddress('pusher', '10.1.2.3')).toBe(false);
    expect(policy.isBlockedAddress('federation', '10.1.2.3')).toBe(true);
    expect(policy.isBlockedAddress('pusher', '8.8.8.8')).toBe(true);
    expect(() => policy.isBlockedAddress('proxy', '8.8.8.8')).toThrow(UnknownPurposeError);
  });
});

describe('withDerivedHosts', () => {
  const outbound = outboundSchema.parse({ sso: { allow: ['manual.example'] } });
  const registration = registrationSchema.parse({});
  const off = { enabled: false };
  const sso = ssoSchema.parse({ native: { google: off, apple: off } });
  const provider = { id: 'oidc', name: 'OIDC', client_id: 'id', client_secret: 'secret' };

  it('adds enabled native providers and preserves configured entries', () => {
    const enabled = withDerivedHosts({ outbound, registration, sso: ssoSchema.parse({}) });
    expect(enabled.sso.allow).toEqual([
      'manual.example',
      'www.googleapis.com',
      'appleid.apple.com',
    ]);
    expect(withDerivedHosts({ outbound, registration, sso }).sso.allow).toEqual(['manual.example']);
    expect(outbound.sso.allow).toEqual(['manual.example']);
  });
  it('derives discovery and explicit browser endpoints with their ports', () => {
    const discovery = { ...provider, issuer: 'https://Issuer.example:8448/tenant' };
    const explicit = {
      ...provider,
      id: 'explicit',
      discover: false,
      issuer: 'https://explicit.example',
      authorization_endpoint: 'https://auth.example',
      token_endpoint: 'https://token.example:9443',
      jwks_uri: 'https://keys.example',
    };
    const browser = ssoSchema.parse({ ...sso, browser_providers: [discovery, explicit] });
    const derived = withDerivedHosts({ outbound, registration, sso: browser }).sso.allow;
    expect(derived.join(' ')).toBe(
      'manual.example issuer.example:8448 explicit.example auth.example token.example:9443 keys.example',
    );
  });
  it.each([
    ['hcaptcha', null, ['api.hcaptcha.com']],
    ['turnstile', null, ['challenges.cloudflare.com']],
    ['recaptcha', null, ['www.google.com']],
    ['hcaptcha', 'https://custom.example:8448/verify', ['custom.example:8448']],
    ['none', 'https://custom.example/verify', []],
  ])('derives captcha %s with URL %s', (provider, verify_url, hosts) => {
    const captcha = { provider, verify_url, site_key: 'site' };
    const config = registrationSchema.parse({ captcha });
    expect(withDerivedHosts({ outbound, sso, registration: config }).captcha.allow).toEqual(hosts);
  });
  it('fails closed for an invalid derived host', () => {
    const invalid = { ...provider, issuer: 'https://issuer.example.' };
    const browser = ssoSchema.parse({ ...sso, browser_providers: [invalid] });
    expect(() => withDerivedHosts({ outbound, registration, sso: browser })).toThrow(RangeError);
  });
});
