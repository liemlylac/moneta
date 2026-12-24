import { API_PREFIX, ROLE_PREFIXES as PROTOCOL_PREFIXES } from '@moneta/protocol';
import type { MonetaConfig } from '../config/schema.js';

export type Role = Exclude<MonetaConfig['instance']['roles'][number], 'all'>;
export type HttpRole = Exclude<Role, 'background' | 'federation_sender'>;

type ProtocolRole = keyof typeof PROTOCOL_PREFIXES;

const claims = Object.entries(PROTOCOL_PREFIXES) as [ProtocolRole, readonly string[]][];

// The protocol lists a single route of another role inside its prefix as a prefix of its own.
const isNested = (path: string) =>
  claims.some(([, prefixes]) => prefixes.some((prefix) => path.startsWith(`${prefix}/`)));

function clientPrefixes(role: ProtocolRole, ...local: string[]): readonly string[] {
  const own = PROTOCOL_PREFIXES[role].filter((path) => !isNested(path));
  return [...own, ...local].map((path) => `${API_PREFIX}${path}`);
}

export const ROLE_PREFIXES: Readonly<Record<HttpRole, readonly string[]>> = {
  // server.md gives the admin API to `generic`; the protocol has no admin endpoint yet.
  generic: clientPrefixes('generic', '/admin'),
  sync: clientPrefixes('sync'),
  messages: clientPrefixes('messages'),
  realtime: clientPrefixes('realtime'),
  media: clientPrefixes('media'),
  keys: clientPrefixes('keys'),
  federation_reader: ['/_moneta/federation/v1'],
};

// Single routes owned by another role than the prefix around them.
export const EXACT_ROUTES: ReadonlyMap<string, HttpRole> = new Map(
  claims.flatMap(([role, prefixes]) =>
    prefixes.filter(isNested).map((path) => [`${API_PREFIX}${path}`, role] as const),
  ),
);

export const HTTP_ROLES = Object.keys(ROLE_PREFIXES) as readonly HttpRole[];
