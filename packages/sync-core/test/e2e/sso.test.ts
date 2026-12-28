import { MemoryKeyStore, jwkThumbprint, pkceChallenge, ssoNonceString } from '@moneta/crypto';
import { SSO_ENDPOINTS } from '@moneta/protocol';
import { fromBase64url, toBase64url } from '@moneta/schema';
import { expect, it } from 'vitest';
import { discover } from '../../src/client/discovery.js';
import type { HttpRequest, StoredSession } from '../../src/client/request.js';
import { createSsoAuth, type BrowserSsoPort, type NativeSsoPort } from '../../src/client/sso.js';
import { MemoryTrustStore } from '../../src/local/trust-store.js';

const b64 = (value: unknown) => toBase64url(new TextEncoder().encode(JSON.stringify(value)));
const unb64 = (part = '') =>
  JSON.parse(new TextDecoder().decode(fromBase64url(part))) as Record<string, never>;
const idToken = (nonce: string) => `${b64({ alg: 'none' })}.${b64({ nonce })}.sig`;
type Id = (typeof SSO_ENDPOINTS)[number]['id'];
const endpoint = <I extends Id>(id: I) =>
  SSO_ENDPOINTS.find((e) => e.id === id) as Extract<(typeof SSO_ENDPOINTS)[number], { id: I }>;

// The server side of client-api.md § SSO, for one provider.
function contractDouble(serverName: string) {
  const flows = new Map<string, Record<string, string>>();
  const reply = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const refuse = () =>
    reply({ error: { code: 'unauthorized', message: '', retryable: false } }, 401);

  function authorize(url: string): string {
    const start = new URL(url);
    const query = endpoint('sso.start').query.parse(Object.fromEntries(start.searchParams));
    const code = `code-${String(flows.size)}`;
    flows.set(code, query);
    return `${query.redirect_uri}?code=${code}`;
  }

  async function send({ url, body, headers }: HttpRequest) {
    const native = url.endsWith('/sso/google/native');
    const schema = endpoint(native ? 'sso.native' : 'sso.exchange').body;
    const input = schema.parse(JSON.parse(body!)) as unknown as Record<string, string>;
    const { jwk } = unb64(headers.dpop?.split('.')[0]);
    const jkt = jwkThumbprint(jwk!);
    const matches = (token: string, random32: string) =>
      unb64(token.split('.')[1]).nonce ===
      (ssoNonceString(serverName, jkt, fromBase64url(random32)!) as unknown);
    if (native) {
      if (!matches(input.idToken!, input.random32!)) return refuse();
    } else {
      const flow = flows.get(input.code!);
      if (
        !flow ||
        flow.code_challenge !== pkceChallenge(input.codeVerifier!) ||
        flow.dpop_jkt !== toBase64url(jkt)
      )
        return refuse();
      flows.delete(input.code!);
    }
    return reply({
      userId: 'u_alice',
      accessToken: `${b64({})}.${b64({ cnf: { jkt: toBase64url(jkt) } })}.sig`,
      refreshToken: 'refresh',
      expiresIn: 600,
      provisional: true,
    });
  }
  return { authorize, send };
}

async function client(serverName: string, double: ReturnType<typeof contractDouble>) {
  const doc = {
    serverName,
    apiBase: 'https://api.home.example',
    versions: ['v1'],
    capabilities: ['sso.google'],
    registration: {
      enabled: true,
      requiresToken: false,
      requiresEmailVerification: false,
      captcha: { provider: 'none' },
    },
    terms: { required: false, documents: [] },
    serverKey: `ed25519:${toBase64url(new Uint8Array(32))}`,
  };
  const found = await discover(serverName, new MemoryTrustStore(), async ({ url }) => ({
    status: 200,
    url,
    body: new TextEncoder().encode(JSON.stringify(doc)),
  }));
  if (found.status !== 'ready') throw new Error('discovery failed');
  const keys = new MemoryKeyStore();
  await keys.generateSigningKey();
  const saved: (StoredSession | null)[] = [];
  const auth = createSsoAuth(found.server, {
    keys,
    send: double.send,
    saveSession: async (value) => {
      saved.push(value);
    },
  });
  return { auth, saved };
}

it('completes both paths from discovery and refuses wrong or replayed proofs', async () => {
  const double = contractDouble('home.example');
  const { auth, saved } = await client('home.example', double);
  let captured = '';
  const provider: NativeSsoPort = async ({ nonce }) => (captured = idToken(nonce));
  expect(await auth.signInNative('google', provider)).toMatchObject({ userId: 'u_alice' });

  let returned = '';
  const browser: BrowserSsoPort = async ({ url }) => (returned = double.authorize(url));
  expect(await auth.signInBrowser('google', 'moneta://sso', browser)).toMatchObject({
    userId: 'u_alice',
  });
  expect(saved).toHaveLength(2);

  const refused = { details: { code: 'unauthorized' } };
  const replay: BrowserSsoPort = async () => returned;
  await expect(auth.signInBrowser('google', 'moneta://sso', replay)).rejects.toMatchObject(refused);

  const otherDevice = await client('home.example', double);
  await expect(otherDevice.auth.signInNative('google', async () => captured)).rejects.toMatchObject(
    refused,
  );
  let unused = '';
  await expect(
    auth.signInBrowser('google', 'moneta://sso', async ({ url }) => {
      unused = double.authorize(url);
      return null;
    }),
  ).rejects.toThrow('canceled');
  await expect(
    otherDevice.auth.signInBrowser('google', 'moneta://sso', async () => unused),
  ).rejects.toMatchObject(refused);

  // Same device: only the verifier of its own attempt redeems a code.
  await expect(
    auth.signInBrowser('google', 'moneta://sso', async () => unused),
  ).rejects.toMatchObject(refused);

  const otherServer = await client('other.example', double);
  await expect(otherServer.auth.signInNative('google', provider)).rejects.toMatchObject(refused);

  expect(saved).toHaveLength(2);
  expect([...otherDevice.saved, ...otherServer.saved]).toEqual([]);
});
