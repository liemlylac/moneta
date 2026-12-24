import {
  API_VERSION,
  capabilitiesOf,
  DISCOVERY_PATH,
  DiscoveryDocument,
  parseServerKey,
  supportsVersion,
  type Capability,
} from '@moneta/protocol';
import type { ServerPin, TrustStore } from '../local/trust-store.js';
import type { ClientWarning } from '../local/warnings.js';

export const MAX_DISCOVERY_BYTES = 65_536;

// The implementation sends no credentials, follows no redirect and stops reading at `maxBytes`.
export type DiscoveryFetcher = (request: {
  url: string;
  maxBytes: number;
  redirect: 'manual';
}) => Promise<{ status: number; url: string; body: Uint8Array }>;

export type DiscoveryPins = Pick<TrustStore, 'pinServer' | 'serverPin' | 'replaceServerPin'>;

export interface DiscoveredServer {
  serverName: string;
  apiBase: string;
  capabilities: ReadonlySet<Capability>;
  registration: DiscoveryDocument['registration'];
  terms: DiscoveryDocument['terms'];
}

// A changed server exposes no `apiBase`, so nothing can send it credentials before `confirm`.
export type Discovery =
  | { status: 'ready'; server: DiscoveredServer }
  | { status: 'changed'; warning: ClientWarning; confirm: () => Promise<DiscoveredServer> };

type ErrorCode =
  | ('bad_domain' | 'unreachable' | 'bad_status' | 'redirected' | 'too_large' | 'invalid')
  | ('insecure_api_base' | 'server_name_mismatch' | 'unsupported_version' | 'stale_confirmation');

export class DiscoveryError extends Error {
  override readonly name = 'DiscoveryError';
  constructor(
    readonly code: ErrorCode,
    options?: ErrorOptions,
  ) {
    super(`discovery: ${code}`, options);
  }
}

function discoveryTarget(domain: string): { serverName: string; url: string } {
  const parsed = DiscoveryDocument.shape.serverName.safeParse(domain.trim().toLowerCase());
  if (!parsed.success) throw new DiscoveryError('bad_domain');
  const url = `https://${parsed.data}${DISCOVERY_PATH}`;
  // The URL parser rewrites some numeric hosts, which would contact a host the user did not type.
  if (!URL.canParse(url) || new URL(url).host !== parsed.data)
    throw new DiscoveryError('bad_domain');
  return { serverName: parsed.data, url };
}

async function fetchDocument(url: string, fetcher: DiscoveryFetcher): Promise<DiscoveryDocument> {
  const response = await fetcher({ url, maxBytes: MAX_DISCOVERY_BYTES, redirect: 'manual' }).catch(
    (cause: unknown) => {
      throw new DiscoveryError('unreachable', { cause });
    },
  );
  if (response.url !== url) throw new DiscoveryError('redirected');
  if (response.status !== 200) throw new DiscoveryError('bad_status');
  if (response.body.length > MAX_DISCOVERY_BYTES) throw new DiscoveryError('too_large');
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.body));
  } catch (cause) {
    throw new DiscoveryError('invalid', { cause });
  }
  const result = DiscoveryDocument.safeParse(json);
  if (result.success) return result.data;
  const badBase = result.error.issues.some((issue) => issue.path[0] === 'apiBase');
  throw new DiscoveryError(badBase ? 'insecure_api_base' : 'invalid');
}

function normalizedApiBase(apiBase: string): string {
  const url = new URL(apiBase);
  if (url.username !== '' || url.password !== '' || /[?#]/.test(apiBase))
    throw new DiscoveryError('insecure_api_base');
  return url.href.replace(/\/+$/, '');
}

// Everything but unknown top-level keys, which the schema has already dropped.
function pinOf(doc: DiscoveryDocument, apiBase: string): ServerPin {
  const serverKey = parseServerKey(doc.serverKey);
  if (serverKey === undefined) throw new DiscoveryError('invalid');
  const discovery = JSON.stringify({
    apiBase,
    versions: [...new Set(doc.versions)].sort(),
    capabilities: [...new Set(doc.capabilities)].sort(),
    registration: doc.registration,
    terms: doc.terms,
  });
  return { serverName: doc.serverName, serverKey, discovery };
}

const samePin = (a: ServerPin | undefined, b: ServerPin | undefined) =>
  a !== undefined &&
  b !== undefined &&
  a.discovery === b.discovery &&
  a.serverKey.join() === b.serverKey.join();

export async function discover(
  domain: string,
  pins: DiscoveryPins,
  fetcher: DiscoveryFetcher,
): Promise<Discovery> {
  const { serverName, url } = discoveryTarget(domain);
  const doc = await fetchDocument(url, fetcher);
  if (doc.serverName !== serverName) throw new DiscoveryError('server_name_mismatch');
  if (!supportsVersion(doc, API_VERSION)) throw new DiscoveryError('unsupported_version');
  const apiBase = normalizedApiBase(doc.apiBase);
  const { registration, terms } = doc;
  const capabilities = capabilitiesOf(doc);
  const server = { serverName, apiBase, capabilities, registration, terms };
  const next = pinOf(doc, apiBase);
  if ((await pins.pinServer(next)) !== 'changed') return { status: 'ready', server };
  const shownAgainst = await pins.serverPin(serverName);
  const confirm = async () => {
    const held = await pins.serverPin(serverName);
    if (!samePin(held, shownAgainst) && !samePin(held, next))
      throw new DiscoveryError('stale_confirmation');
    await pins.replaceServerPin(next);
    return server;
  };
  return { status: 'changed', warning: { code: 'W7', serverName }, confirm };
}

export type RegistrationBlock =
  'disabled' | 'token_required' | 'terms_required' | 'captcha_required';

export function registrationBlock(
  server: Pick<DiscoveredServer, 'registration' | 'terms'>,
  given: { token?: string; captcha?: string; termsAccepted?: boolean },
): RegistrationBlock | undefined {
  const { enabled, requiresToken, captcha } = server.registration;
  if (!enabled) return 'disabled';
  if (requiresToken && !given.token) return 'token_required';
  if (server.terms.required && given.termsAccepted !== true) return 'terms_required';
  if (captcha.provider !== 'none' && !given.captcha) return 'captcha_required';
  return undefined;
}
