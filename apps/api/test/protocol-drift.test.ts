import * as protocol from '@moneta/protocol';
import { describe, expect, it } from 'vitest';
import * as ceilings from '../src/config/ceilings.js';
import { monetaConfigSchema } from '../src/config/index.js';
import { buildRoleModules, getSelectedRoles } from '../src/roles/build-role-modules.js';
import { routeOwners } from '../src/roles/check-route-ownership.js';
import { EXACT_ROUTES, ROLE_PREFIXES } from '../src/roles/roles.js';
import * as unversioned from '../src/roles/unversioned.js';

const clientRoles = ['generic', 'sync', 'messages', 'realtime', 'media', 'keys'] as const;

const protocolTable = {
  generic: [
    '/auth',
    '/sso',
    '/devices',
    '/pushers',
    '/users',
    '/contacts',
    '/spaces',
    '/realtime/ticket',
  ],
  sync: ['/sync'],
  messages: ['/messages'],
  realtime: ['/realtime'],
  media: ['/media'],
  keys: ['/keys'],
};

const full = (path: string) => `${protocol.API_PREFIX}${path}`;

describe('protocol drift', () => {
  it('has exactly the client-API roles in both prefix tables', () => {
    expect(Object.keys(protocol.ROLE_PREFIXES).sort()).toEqual([...clientRoles].sort());
    expect(Object.keys(ROLE_PREFIXES).sort()).toEqual([...clientRoles, 'federation_reader'].sort());
  });

  it('runs every protocol role as a worker role', () => {
    const config = monetaConfigSchema.parse({
      server: { server_name: 'example.com' },
      storage: { driver: 'memory' },
    });
    expect(getSelectedRoles(buildRoleModules(config))).toEqual(
      expect.arrayContaining(Object.keys(protocol.ROLE_PREFIXES)),
    );
  });

  it('gives no HTTP prefix to the roles without routes', () => {
    expect(ROLE_PREFIXES).not.toHaveProperty('background');
    expect(ROLE_PREFIXES).not.toHaveProperty('federation_sender');
  });

  it('differs from the protocol table only by the admin API and the exact ticket route', () => {
    expect(protocol.ROLE_PREFIXES).toEqual(protocolTable);
    expect([...EXACT_ROUTES]).toEqual([[full('/realtime/ticket'), 'generic']]);
    for (const role of clientRoles) {
      const local = role === 'generic' ? ['/admin'] : [];
      const exact = [...EXACT_ROUTES].filter(([, owner]) => owner === role).map(([path]) => path);
      expect([...ROLE_PREFIXES[role], ...exact].sort()).toEqual(
        [...protocolTable[role], ...local].map(full).sort(),
      );
    }
  });

  it.each(protocol.ENDPOINTS.map((endpoint) => [endpoint.id, endpoint] as const))(
    'lets the protocol role own the route of %s',
    (_id, { path, role }) => {
      expect(routeOwners(full(path))).toEqual([role]);
    },
  );

  it('pins the discovery path and the sync ceilings', () => {
    for (const source of [protocol, unversioned]) {
      expect(source.DISCOVERY_PATH).toBe('/.well-known/moneta/server');
    }
    for (const source of [protocol, ceilings]) {
      expect(source.MAX_PULL_LIMIT).toBe(500);
      expect(source.MAX_PUSH_RECORDS).toBe(500);
    }
  });
});
