import { createPkcePair, generateSsoRandom, jwkThumbprint, ssoNonceString } from '@moneta/crypto';
import { API_PREFIX, SSO_ENDPOINTS, type Session } from '@moneta/protocol';
import { toBase64url } from '@moneta/schema';
import { z } from 'zod';
import type { DiscoveredServer } from './discovery.js';
import { createRequestClient, type RequestClientOptions } from './request.js';

type SsoEndpoint = (typeof SSO_ENDPOINTS)[number];
const endpoint = <I extends SsoEndpoint['id']>(id: I) => {
  const found = SSO_ENDPOINTS.find((entry) => entry.id === id);
  if (!found) throw new Error('missing sso endpoint');
  return found as Extract<SsoEndpoint, { id: I }>;
};

export type SsoProvider = 'google' | 'apple';

/** The platform's native sign-in. Returns the ID token, or `null` when the user cancels. */
export type NativeSsoPort = (request: {
  provider: SsoProvider;
  nonce: string;
}) => Promise<string | null>;

/** Opens `url` and returns the URL the browser was sent back to, or `null` when the user cancels. */
export type BrowserSsoPort = (request: {
  url: string;
  redirectUri: string;
}) => Promise<string | null>;

export interface SsoSignUp {
  registrationToken?: string;
  termsAccepted?: boolean;
}

export type SsoFailure =
  'unavailable' | 'canceled' | 'stale' | 'invalid_redirect' | 'invalid_callback';

export class SsoError extends Error {
  override readonly name = 'SsoError';

  constructor(readonly failure: SsoFailure) {
    super(`sso: ${failure}`);
  }
}

export function ssoProviders(server: Pick<DiscoveredServer, 'capabilities'>): SsoProvider[] {
  return (['google', 'apple'] as const).filter((p) => server.capabilities.has(`sso.${p}`));
}

function codeFrom(returned: unknown, redirectUri: string): string {
  const { data: callback } = z.string().safeParse(returned);
  if (callback === undefined || !URL.canParse(callback)) throw new SsoError('invalid_callback');
  const url = new URL(callback);
  const params = [...url.searchParams];
  url.search = '';
  const [name, value] = params[0] ?? [];
  if (url.href !== new URL(redirectUri).href || params.length !== 1 || !value)
    throw new SsoError('invalid_callback');
  if (name === 'error' && value === 'access_denied') throw new SsoError('canceled');
  if (name !== 'code') throw new SsoError('invalid_callback');
  return value;
}

// The caller supplies an already generated device key, as for email login.
export function createSsoAuth(
  server: DiscoveredServer,
  options: Omit<RequestClientOptions, 'apiBase'>,
) {
  const request = createRequestClient({ ...options, apiBase: server.apiBase });
  let latest = 0;

  // A newer attempt makes every older one stale.
  async function begin(provider: SsoProvider) {
    if (!ssoProviders(server).includes(provider)) throw new SsoError('unavailable');
    const attempt = ++latest;
    const assertLatest = () => {
      if (attempt !== latest) throw new SsoError('stale');
    };
    const jkt = jwkThumbprint(await options.keys.publicKey());
    return { jkt, random: generateSsoRandom(), assertLatest };
  }

  async function adopt(session: Session, assertLatest: () => void): Promise<Session> {
    await request.adoptSession(session, assertLatest);
    return session;
  }

  async function signInNative(
    provider: SsoProvider,
    port: NativeSsoPort,
    signUp: SsoSignUp = {},
  ): Promise<Session> {
    const { jkt, random, assertLatest } = await begin(provider);
    const nonce = ssoNonceString(server.serverName, jkt, random);
    assertLatest();
    const idToken = await port({ provider, nonce });
    assertLatest();
    if (idToken === null) throw new SsoError('canceled');
    const session = await request.call(endpoint('sso.native'), {
      params: { provider },
      body: { ...signUp, idToken, random32: toBase64url(random) },
    });
    return adopt(session, assertLatest);
  }

  async function signInBrowser(
    provider: SsoProvider,
    redirectUri: string,
    port: BrowserSsoPort,
    signUp: SsoSignUp = {},
  ): Promise<Session> {
    if (!URL.canParse(redirectUri) || /[?#]/.test(redirectUri))
      throw new SsoError('invalid_redirect');
    const { jkt, random, assertLatest } = await begin(provider);
    const { verifier, challenge } = createPkcePair();
    const query = endpoint('sso.start').query.parse({
      redirect_uri: redirectUri,
      code_challenge: challenge,
      dpop_jkt: toBase64url(jkt),
      random32: toBase64url(random),
    });
    const path = endpoint('sso.start').path.replace('{provider}', provider);
    const url = new URL(`${server.apiBase.replace(/\/+$/, '')}${API_PREFIX}${path}`);
    url.search = new URLSearchParams(query).toString();
    assertLatest();
    const callback = await port({ url: url.href, redirectUri });
    assertLatest();
    if (callback === null) throw new SsoError('canceled');
    const session = await request.call(endpoint('sso.exchange'), {
      params: { provider },
      body: { ...signUp, code: codeFrom(callback, redirectUri), codeVerifier: verifier },
    });
    return adopt(session, assertLatest);
  }

  return { signInNative, signInBrowser, request };
}
