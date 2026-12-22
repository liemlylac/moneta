import type { z } from 'zod';

export type Role = 'generic' | 'sync' | 'messages' | 'realtime' | 'media' | 'keys';

// server.md § Worker roles. First match wins (`generic` holds `/realtime/ticket`) and takes the rest.
export const ROLE_PREFIXES: Record<Role, readonly string[]> = {
  generic: [
    ...['/auth', '/sso', '/devices', '/pushers', '/users', '/contacts', '/spaces'],
    '/realtime/ticket',
  ],
  sync: ['/sync'],
  messages: ['/messages'],
  realtime: ['/realtime'],
  media: ['/media'],
  keys: ['/keys'],
};

export interface Endpoint {
  id: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Relative to `API_PREFIX`. */
  path: string;
  role: Role;
  auth: 'none' | 'dpop';
  params?: z.ZodType;
  query?: z.ZodType;
  body?: z.ZodType;
  response: z.ZodType;
}

function roleOf(path: string): Role {
  const claims = Object.entries(ROLE_PREFIXES) as [Role, readonly string[]][];
  const claim = claims.find(([, prefixes]) =>
    prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`)),
  );
  return claim?.[0] ?? 'generic';
}

export function defineEndpoint<const E extends Endpoint>(endpoint: E): E {
  const { id, path, role } = endpoint;
  const relative = path.startsWith('/') && !path.startsWith('/_moneta');
  if (!relative || roleOf(path) !== role)
    throw new Error(`endpoint ${id}: path ${path} is not under the prefixes of role ${role}`);
  return endpoint;
}
