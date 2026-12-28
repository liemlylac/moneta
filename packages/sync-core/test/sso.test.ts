import { MemoryKeyStore, jwkThumbprint, pkceChallenge, ssoNonceString } from '@moneta/crypto';
import { fromBase64url, toBase64url } from '@moneta/schema';
import { afterEach, beforeAll, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { DiscoveredServer } from '../src/client/discovery.js';
import type { HttpRequest, StoredSession } from '../src/client/request.js';
import {
  createSsoAuth,
  SsoError,
  ssoProviders,
  type BrowserSsoPort,
  type NativeSsoPort,
} from '../src/client/sso.js';

const REDIRECT = 'moneta://sso';
const server: DiscoveredServer = {
  serverName: 'home.example',
  apiBase: 'https://api.home.example/m/',
  capabilities: new Set(['sso.google']),
  registration: {
    enabled: true,
    requiresToken: false,
    requiresEmailVerification: false,
    captcha: { provider: 'none' },
  },
  terms: { required: false, documents: [] },
};
const keys = new MemoryKeyStore();
let jkt: Uint8Array;
beforeAll(async () => {
  jkt = jwkThumbprint(await keys.generateSigningKey());
});

afterEach(() => {
  vi.restoreAllMocks();
});

// Runs `meanwhile` while the next read of the device key is still pending.
function delayNextKeyRead(meanwhile: () => Promise<unknown>) {
  const read = keys.publicKey.bind(keys);
  vi.spyOn(keys, 'publicKey').mockImplementationOnce(async () => {
    await meanwhile();
    return read();
  });
}

function setup(boundTo = () => toBase64url(jkt), found = server) {
  const sent: { url: string; body: Record<string, string> }[] = [];
  const saved: (StoredSession | null)[] = [];
  const b64 = (value: unknown) => toBase64url(new TextEncoder().encode(JSON.stringify(value)));
  const auth = createSsoAuth(found, {
    keys,
    send: async ({ url, body }: HttpRequest) => {
      sent.push({ url, body: JSON.parse(body ?? '{}') as Record<string, string> });
      return new Response(
        JSON.stringify({
          userId: 'u_alice',
          accessToken: `${b64({})}.${b64({ cnf: { jkt: boundTo() } })}.sig`,
          refreshToken: 'refresh',
          expiresIn: 600,
          provisional: true,
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    },
    saveSession: async (value) => {
      saved.push(value);
    },
  });
  return { auth, sent, saved };
}

const token: NativeSsoPort = async () => 'a.b.c';
const back =
  (to: string): BrowserSsoPort =>
  async () =>
    to;

describe('ssoProviders', () => {
  it('lists only the advertised providers', () => {
    expect(ssoProviders(server)).toEqual(['google']);
    expect(ssoProviders({ capabilities: new Set(['sso.apple', 'chat']) })).toEqual(['apple']);
    expect(ssoProviders({ capabilities: new Set() })).toEqual([]);
  });
});

it('names its failure and types its ports', () => {
  expect(new SsoError('stale')).toMatchObject({ name: 'SsoError', failure: 'stale' });
  expectTypeOf<Awaited<ReturnType<NativeSsoPort>>>().toEqualTypeOf<string | null>();
  expectTypeOf<Awaited<ReturnType<BrowserSsoPort>>>().toEqualTypeOf<string | null>();
});

describe('signInNative', () => {
  it('binds the nonce to the server and device and adopts the session', async () => {
    const { auth, sent, saved } = setup();
    let nonce = '';
    await auth.signInNative(
      'google',
      async (request) => {
        nonce = request.nonce;
        return 'a.b.c';
      },
      { registrationToken: 'invite', termsAccepted: true },
    );
    const random = fromBase64url(sent[0]!.body.random32!)!;
    expect(nonce).toBe(ssoNonceString('home.example', jkt, random));
    expect(sent[0]).toMatchObject({
      url: 'https://api.home.example/m/_moneta/client/v1/sso/google/native',
      body: { idToken: 'a.b.c', registrationToken: 'invite', termsAccepted: true },
    });
    expect(saved).toHaveLength(1);
    await auth.signInNative('google', token);
    expect(sent[1]!.body.random32).not.toBe(sent[0]!.body.random32);
  });

  it('sends nothing without the capability, a token or a valid token', async () => {
    const { auth, sent, saved } = setup();
    await expect(auth.signInNative('apple', token)).rejects.toMatchObject({
      failure: 'unavailable',
    });
    await expect(auth.signInNative('google', async () => null)).rejects.toMatchObject({
      failure: 'canceled',
    });
    await expect(auth.signInNative('google', async () => 'not a jwt')).rejects.toMatchObject({
      failure: 'invalid_request',
    });
    await expect(
      auth.signInNative('google', () => Promise.reject(new Error('provider down'))),
    ).rejects.toThrow('provider down');
    expect([sent, saved]).toEqual([[], []]);
  });

  it('rejects a session bound to another device', async () => {
    const { auth, saved } = setup(() => 'other');
    await expect(auth.signInNative('google', token)).rejects.toMatchObject({
      failure: 'session_rejected',
    });
    expect(saved).toEqual([]);
  });

  it('drops an attempt overtaken while the provider was open, but not by a refused one', async () => {
    const { auth, sent } = setup();
    let release = (_token: string) => {};
    const held = new Promise<string>((resolve) => (release = resolve));
    const old = auth.signInNative('google', () => held);
    const refused = expect(old).rejects.toMatchObject({ failure: 'stale' });
    await auth.signInNative('google', token);
    release('a.b.c');
    await refused;
    expect(sent).toHaveLength(1);

    await auth.signInNative('google', async () => {
      await expect(auth.signInNative('apple', token)).rejects.toThrow('unavailable');
      return 'a.b.c';
    });
    expect(sent).toHaveLength(2);
  });

  it.each(['native', 'browser'])(
    'sends nothing when overtaken inside the %s provider',
    async (kind) => {
      const { auth, sent } = setup();
      const overtaken = (answer: string) => async () => {
        await expect(auth.signInNative('google', async () => null)).rejects.toThrow('canceled');
        return answer;
      };
      const old =
        kind === 'native'
          ? auth.signInNative('google', overtaken('a.b.c'))
          : auth.signInBrowser('google', REDIRECT, overtaken(`${REDIRECT}?code=c`));
      await expect(old).rejects.toMatchObject({ failure: 'stale' });
      expect(sent).toEqual([]);
    },
  );

  it('does not adopt an answer overtaken on the wire', async () => {
    let newer: Promise<unknown> | undefined;
    const { auth, saved } = setup(() => {
      newer ??= auth.signInNative('google', async () => null).catch(() => undefined);
      return toBase64url(jkt);
    });
    await expect(auth.signInNative('google', token)).rejects.toMatchObject({ failure: 'stale' });
    await newer;
    expect(saved).toEqual([]);
  });
});

describe('overtaken during a key read', () => {
  const cancel = (auth: ReturnType<typeof setup>['auth']) => () =>
    expect(auth.signInNative('google', async () => null)).rejects.toThrow('canceled');

  it('does not replace the session', async () => {
    const { auth, saved } = setup(() => {
      delayNextKeyRead(cancel(auth));
      return toBase64url(jkt);
    });
    await expect(auth.signInNative('google', token)).rejects.toMatchObject({ failure: 'stale' });
    expect(saved).toEqual([]);
  });

  it('opens neither provider', async () => {
    const { auth, sent } = setup();
    const port = vi.fn(async () => null);
    for (const signIn of [
      () => auth.signInNative('google', port),
      () => auth.signInBrowser('google', REDIRECT, port),
    ]) {
      delayNextKeyRead(cancel(auth));
      await expect(signIn()).rejects.toMatchObject({ failure: 'stale' });
    }
    expect(port).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });
});

describe('both providers', () => {
  const both = { ...server, capabilities: new Set(['sso.google', 'sso.apple'] as const) };
  const signUp = { registrationToken: 'invite', termsAccepted: true };

  it.each(['google', 'apple'] as const)('routes %s on both paths', async (provider) => {
    const { auth, sent } = setup(undefined, both);
    const asked: string[] = [];
    await auth.signInNative(provider, async (request) => {
      asked.push(request.provider);
      return 'a.b.c';
    });
    await auth.signInBrowser(
      provider,
      REDIRECT,
      async ({ url }) => {
        asked.push(new URL(url).pathname);
        return `${REDIRECT}?code=one`;
      },
      signUp,
    );
    const root = `/m/_moneta/client/v1/sso/${provider}`;
    expect(asked).toEqual([provider, `${root}/start`]);
    expect(sent.map(({ url }) => new URL(url).pathname)).toEqual([
      `${root}/native`,
      `${root}/exchange`,
    ]);
    expect(sent[1]!.body).toMatchObject(signUp);
  });
});

describe('signInBrowser', () => {
  it('uses a fresh PKCE pair and random value on each attempt', async () => {
    const { auth, sent } = setup();
    const starts: URLSearchParams[] = [];
    const port: BrowserSsoPort = async ({ url }) => {
      starts.push(new URL(url).searchParams);
      return `${REDIRECT}?code=one`;
    };
    await auth.signInBrowser('google', REDIRECT, port);
    await auth.signInBrowser('google', REDIRECT, port);
    const distinct = (values: unknown[]) => new Set(values).size;
    expect(distinct(starts.map((q) => q.get('code_challenge')))).toBe(2);
    expect(distinct(sent.map(({ body }) => body.codeVerifier))).toBe(2);
    expect(distinct([...starts.map((q) => q.get('random32')), toBase64url(jkt)])).toBe(3);
  });

  it.each([[[`${REDIRECT}?code=one`]], [new URL(`${REDIRECT}?code=one`)], [undefined], [7]])(
    'refuses the non-string return %s',
    async (returned) => {
      const { auth, sent } = setup();
      const port = (async () => returned) as unknown as BrowserSsoPort;
      await expect(auth.signInBrowser('google', REDIRECT, port)).rejects.toMatchObject({
        failure: 'invalid_callback',
      });
      expect(sent).toEqual([]);
    },
  );

  it('starts with PKCE and the device thumbprint, then exchanges the code once', async () => {
    const { auth, sent, saved } = setup();
    let start = new URL('https://unset.example');
    await auth.signInBrowser('google', REDIRECT, async ({ url }) => {
      start = new URL(url);
      return `${REDIRECT}?code=one`;
    });
    expect(start.pathname).toBe('/m/_moneta/client/v1/sso/google/start');
    expect(Object.fromEntries(start.searchParams)).toEqual({
      redirect_uri: REDIRECT,
      code_challenge: pkceChallenge(sent[0]!.body.codeVerifier!),
      dpop_jkt: toBase64url(jkt),
      random32: expect.stringMatching(/^[\w-]{43}$/) as string,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body.code).toBe('one');
    expect(saved).toHaveLength(1);
  });

  it.each([
    ['not a url', 'invalid_callback'],
    ['evil://sso?code=one', 'invalid_callback'],
    ['moneta://evil?code=one', 'invalid_callback'],
    [`${REDIRECT}/x?code=one`, 'invalid_callback'],
    [`${REDIRECT}?code=one#x`, 'invalid_callback'],
    [REDIRECT, 'invalid_callback'],
    [`${REDIRECT}?code=`, 'invalid_callback'],
    [`${REDIRECT}?code=one&code=two`, 'invalid_callback'],
    [`${REDIRECT}?state=one`, 'invalid_callback'],
    [`${REDIRECT}?error=server_error`, 'invalid_callback'],
    [`${REDIRECT}?error=access_denied`, 'canceled'],
  ])('refuses the return %s', async (callback, failure) => {
    const { auth, sent } = setup();
    await expect(auth.signInBrowser('google', REDIRECT, back(callback))).rejects.toMatchObject({
      failure,
    });
    expect(sent).toEqual([]);
  });

  it('refuses a bad redirect, a missing capability, cancel and a stale return', async () => {
    const { auth, sent } = setup();
    const good = back(`${REDIRECT}?code=one`);
    for (const redirect of ['relative', `${REDIRECT}?a=1`, `${REDIRECT}#a`])
      await expect(auth.signInBrowser('google', redirect, good)).rejects.toMatchObject({
        failure: 'invalid_redirect',
      });
    await expect(auth.signInBrowser('apple', REDIRECT, good)).rejects.toMatchObject({
      failure: 'unavailable',
    });
    await expect(auth.signInBrowser('google', REDIRECT, async () => null)).rejects.toMatchObject({
      failure: 'canceled',
    });
    const overtaken = auth.signInBrowser('google', REDIRECT, async () => {
      await expect(auth.signInNative('google', async () => null)).rejects.toThrow();
      return `${REDIRECT}?code=one`;
    });
    await expect(overtaken).rejects.toMatchObject({ failure: 'stale' });
    expect(sent).toEqual([]);
  });
});
