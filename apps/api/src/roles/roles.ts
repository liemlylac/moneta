import type { MonetaConfig } from '../config/schema.js';

export type Role = Exclude<MonetaConfig['instance']['roles'][number], 'all'>;
type HttpRole = Exclude<Role, 'background' | 'federation_sender'>;

const client = '/_moneta/client/v1';

export const ROLE_PREFIXES: Readonly<Record<HttpRole, readonly string[]>> = {
  generic: ['auth', 'sso', 'devices', 'pushers', 'users', 'contacts', 'spaces', 'admin'].map(
    (segment) => `${client}/${segment}`,
  ),
  sync: [`${client}/sync`],
  messages: [`${client}/messages`],
  realtime: [`${client}/realtime`],
  media: [`${client}/media`],
  keys: [`${client}/keys`],
  federation_reader: ['/_moneta/federation/v1'],
};

export const HTTP_ROLES = Object.keys(ROLE_PREFIXES) as readonly HttpRole[];
