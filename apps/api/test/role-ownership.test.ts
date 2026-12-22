import { Controller, Get, Module, type Type } from '@nestjs/common';
import { HttpAdapterHost, RouterModule } from '@nestjs/core';
import type { FastifyInstance } from 'fastify';
import { expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { monetaConfigSchema } from '../src/config/index.js';
import { GenericModule } from '../src/modules/generic/generic.module.js';
import { buildRoleModules } from '../src/roles/build-role-modules.js';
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
  const routes = new Set<string>();

  @RoleRoute('generic')
  @Controller()
  class PublicController {
    @Get([DISCOVERY_PATH, ROOT_PATH])
    get() {
      return 'public';
    }
  }

  @RoleRoute('sync')
  @Controller('/_moneta/client/v1/sync')
  class SyncController {
    @Get(['push', 'pull/:seq'])
    get() {
      return 'sync';
    }
  }

  @Module({
    controllers: [PublicController, SyncController],
    providers: [
      {
        provide: 'route-list',
        inject: [HttpAdapterHost],
        useFactory: ({ httpAdapter }: HttpAdapterHost) => {
          const fastify: FastifyInstance = httpAdapter.getInstance();
          fastify.addHook('onRoute', ({ url }) => {
            routes.add(url);
          });
          return routes;
        },
      },
    ],
  })
  class FixtureModule {}

  const app = await createApp({ modules: [...allModules(), FixtureModule] });
  onTestFinished(() => app.close());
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
  expect(routes).toEqual(
    new Set([
      ...UNVERSIONED_ROUTES,
      '/_moneta/client/v1/sync/push',
      '/_moneta/client/v1/sync/pull/:seq',
    ]),
  );
  for (const url of routes) {
    const owners = HTTP_ROLES.filter(
      (role) =>
        (role === 'generic' && UNVERSIONED_ROUTES.includes(url)) ||
        ROLE_PREFIXES[role].some((prefix) => url === prefix || url.startsWith(`${prefix}/`)),
    );
    expect(owners).toEqual([UNVERSIONED_ROUTES.includes(url) ? 'generic' : 'sync']);
  }
  for (const url of [DISCOVERY_PATH, ROOT_PATH]) {
    expect((await app.inject({ url })).body).toBe('public');
  }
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
