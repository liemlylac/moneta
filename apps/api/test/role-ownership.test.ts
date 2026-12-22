import { All, Controller, Get, Module, Post, type Type } from '@nestjs/common';
import { HttpAdapterHost, RouterModule } from '@nestjs/core';
import type { FastifyInstance } from 'fastify';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { monetaConfigSchema } from '../src/config/index.js';
import { GenericModule } from '../src/modules/generic/generic.module.js';
import { SyncModule } from '../src/modules/sync/sync.module.js';
import { buildRoleModules } from '../src/roles/build-role-modules.js';
import { routeOwners } from '../src/roles/check-route-ownership.js';
import { RoleRoute } from '../src/roles/role-route.js';
import { HTTP_ROLES, ROLE_PREFIXES, type Role } from '../src/roles/roles.js';
import {
  DISCOVERY_PATH,
  HEALTH_PATH,
  ROOT_PATH,
  UNVERSIONED_ROUTES,
} from '../src/roles/unversioned.js';

const allModules = () =>
  buildRoleModules(
    monetaConfigSchema.parse({
      server: { server_name: 'example.com' },
      storage: { driver: 'memory' },
    }),
  );

function controllerModule(controller: Type) {
  @Module({ controllers: [controller] })
  class FixtureModule {}
  return FixtureModule;
}

it('lists the registered paths and verifies each has one owner', async ({ onTestFinished }) => {
  const routes: { url: string; method: string | string[] }[] = [];

  @RoleRoute('sync')
  @Controller('/_moneta/client/v1/sync')
  class SyncController {
    @Get(['push', 'pull/:seq', 'files/*'])
    get() {
      return 'sync';
    }

    @All('any')
    any() {
      return 'any';
    }
  }

  @Module({
    controllers: [SyncController],
    providers: [
      {
        provide: 'route-list',
        inject: [HttpAdapterHost],
        useFactory: ({ httpAdapter }: HttpAdapterHost) => {
          const fastify: FastifyInstance = httpAdapter.getInstance();
          fastify.addHook('onRoute', ({ url, method }) => {
            routes.push({ url, method });
          });
          return routes;
        },
      },
    ],
  })
  class FixtureModule {}

  const app = await createApp({ modules: [...allModules(), FixtureModule] });
  onTestFinished(() => app.close());

  const urls = routes.map(({ url }) => url);
  expect(urls).toEqual(
    expect.arrayContaining([
      HEALTH_PATH,
      '/_moneta/client/v1/sync/push',
      '/_moneta/client/v1/sync/pull/:seq',
      '/_moneta/client/v1/sync/files/*',
      '/_moneta/client/v1/sync/any',
    ]),
  );
  expect(routes.flatMap(({ method }) => method)).toContain('HEAD');
  for (const url of urls) expect(routeOwners(url)).toHaveLength(1);
  expect((await app.inject({ method: 'HEAD', url: HEALTH_PATH })).statusCode).toBe(200);
});

it('keeps the role prefixes and unversioned routes of the server spec', () => {
  expect(HTTP_ROLES).toEqual(Object.keys(ROLE_PREFIXES));
  expect(ROLE_PREFIXES).toEqual({
    generic: ['auth', 'sso', 'devices', 'pushers', 'users', 'contacts', 'spaces', 'admin'].map(
      (segment) => `/_moneta/client/v1/${segment}`,
    ),
    sync: ['/_moneta/client/v1/sync'],
    messages: ['/_moneta/client/v1/messages'],
    realtime: ['/_moneta/client/v1/realtime'],
    media: ['/_moneta/client/v1/media'],
    keys: ['/_moneta/client/v1/keys'],
    federation_reader: ['/_moneta/federation/v1'],
  });
  expect(UNVERSIONED_ROUTES).toEqual(['/_moneta/health', '/.well-known/moneta/server', '/']);
});

it.each([
  [HEALTH_PATH, ['generic']],
  [DISCOVERY_PATH, ['generic']],
  [ROOT_PATH, ['generic']],
  ['/_moneta/client/v1/realtime/ticket', ['generic']],
  ['/_moneta/client/v1/realtime', ['realtime']],
  ['/_moneta/client/v1/realtime/ticket/x', ['realtime']],
  ['/_moneta/client/v1/sync-extra', []],
  ['/_moneta/health/extra', []],
])('gives %s to %j', (path, owners) => {
  expect(routeOwners(path)).toEqual(owners);
});

it.each([
  ['generic', undefined],
  ['realtime', /TicketController: role realtime cannot own .*owners: generic/],
] as const)('lets only generic issue tickets, not %s', async (role, failure) => {
  @RoleRoute(role)
  @Controller('/_moneta/client/v1/realtime/ticket')
  class TicketController {
    @Post()
    issue() {}
  }

  const boot = createApp({ modules: [...allModules(), controllerModule(TicketController)] });
  if (failure) await expect(boot).rejects.toThrow(failure);
  else await (await boot).close();
});

function rawRouteModule(register: (fastify: FastifyInstance) => unknown) {
  @Module({
    providers: [
      {
        provide: 'raw-route',
        inject: [HttpAdapterHost],
        useFactory: ({ httpAdapter }: HttpAdapterHost) => register(httpAdapter.getInstance()),
      },
    ],
  })
  class RawModule {}
  return RawModule;
}

const reply = () => 'raw';
const keysRoute = '/_moneta/client/v1/keys/rogue';
const syncOnly = () => [SyncModule];

it.each([
  ['an undeclared route', (f) => f.get(keysRoute, reply), /GET .*keys\/rogue must declare a role/],
  [
    'a route declared for another role',
    (f) => f.get(keysRoute, { config: { role: 'sync' } }, reply),
    /role sync cannot own .*keys\/rogue/,
  ],
  [
    'a route of a disabled role',
    (f) => f.get(keysRoute, { config: { role: 'keys' } }, reply),
    /role keys is disabled/,
  ],
  [
    'a route of a plugin',
    (f) =>
      f.register(
        async (child) => {
          await Promise.resolve();
          child.post('/rogue', reply);
        },
        { prefix: '/_moneta/client/v1/keys' },
      ),
    /POST .*keys\/rogue must declare a role/,
  ],
  [
    'a preflight route of its own',
    (f) => f.options(keysRoute, reply),
    /OPTIONS .*must declare a role/,
  ],
] satisfies [string, (fastify: FastifyInstance) => unknown, RegExp][])(
  'fails startup on %s registered on Fastify',
  async (_name, register, failure) => {
    await expect(createApp({ modules: [...syncOnly(), rawRouteModule(register)] })).rejects.toThrow(
      failure,
    );
  },
);

it('serves a declared Fastify route and automatic preflight requests', async ({
  onTestFinished,
}) => {
  const url = '/_moneta/client/v1/sync/raw';
  const app = await createApp({
    modules: [
      ...allModules(),
      rawRouteModule((f) => f.get(url, { config: { role: 'sync' } }, reply)),
    ],
  });
  onTestFinished(() => app.close());
  app.enableCors({ origin: true });

  expect((await app.inject({ url })).body).toBe('raw');
  expect((await app.inject({ method: 'HEAD', url })).statusCode).toBe(200);
  const preflight = await app.inject({
    method: 'OPTIONS',
    url,
    headers: { origin: 'https://web.example.com', 'access-control-request-method': 'GET' },
  });
  expect(preflight.statusCode).toBe(204);
});

it('closes the application when the ownership check fails', async () => {
  const destroyed = vi.fn();

  @Controller('/_moneta/client/v1/auth')
  class UndeclaredController {}

  @Module({
    controllers: [UndeclaredController],
    providers: [{ provide: 'resource', useValue: { onModuleDestroy: destroyed } }],
  })
  class ResourceModule {}

  await expect(createApp({ modules: [...allModules(), ResourceModule] })).rejects.toThrow(
    /must declare a role/,
  );
  expect(destroyed).toHaveBeenCalledOnce();
});

it.each([HEALTH_PATH, DISCOVERY_PATH, ROOT_PATH])(
  'rejects %s for any non-generic role',
  async (path) => {
    const otherRoles: Role[] = [
      ...HTTP_ROLES.filter((role) => role !== 'generic'),
      'background',
      'federation_sender',
    ];
    for (const role of otherRoles) {
      @RoleRoute(role)
      @Controller(path)
      class WrongOwner {
        @Get()
        get() {}
      }

      await expect(createApp({ modules: [controllerModule(WrongOwner)] })).rejects.toThrow(
        new RegExp(`WrongOwner.*${role}`),
      );
    }
  },
);

it.each([
  ['/_moneta/client/v1/messages', 'messages'],
  ['/_moneta/client/v1/sync-extra', 'none'],
  ['/_moneta/health/extra', 'none'],
])('checks all controller aliases, including %s', async (path, owner) => {
  @RoleRoute('sync')
  @Controller(['/_moneta/client/v1/sync', path])
  class MismatchedController {
    @Get()
    get() {}
  }

  @RoleRoute('messages')
  @Controller('/_moneta/client/v1/messages')
  class MessagesOwner {
    @Get()
    get() {}
  }

  await expect(
    createApp({
      modules: [
        ...allModules(),
        controllerModule(MessagesOwner),
        controllerModule(MismatchedController),
      ],
    }),
  ).rejects.toThrow(new RegExp(`MismatchedController.*sync.*owners: ${owner}`));
});

it('includes RouterModule prefixes when validating the effective path', async () => {
  @RoleRoute('sync')
  @Controller('/_moneta/client/v1/sync')
  class NestedController {
    @Get()
    get() {}
  }
  const nested = controllerModule(NestedController);

  await expect(
    createApp({
      modules: [
        ...allModules(),
        nested,
        RouterModule.register([{ path: 'extra', module: nested }]),
      ],
    }),
  ).rejects.toThrow(/NestedController.*sync.*\/extra\//);
});

it('rejects an undeclared controller from a transitive import in role mode', async () => {
  @Controller('/_moneta/client/v1/auth')
  class UndeclaredController {}

  @Module({ imports: [controllerModule(UndeclaredController)] })
  class AdditionalModule {}

  await expect(createApp({ modules: [...allModules(), AdditionalModule] })).rejects.toThrow(
    /UndeclaredController must declare a role/,
  );
});

it('rejects a controller from an unselected role even when its path is valid', async () => {
  @RoleRoute('sync')
  @Controller('/_moneta/client/v1/sync')
  class DisabledController {
    @Get()
    get() {}
  }

  await expect(
    createApp({ modules: [GenericModule, controllerModule(DisabledController)] }),
  ).rejects.toThrow(/DisabledController: role sync is disabled/);
});
