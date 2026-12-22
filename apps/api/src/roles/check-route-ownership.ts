import { MODULE_PATH, PATH_METADATA } from '@nestjs/common/internal';
import { RequestMethod } from '@nestjs/common';
import { ApplicationConfig, MetadataScanner, type ModulesContainer } from '@nestjs/core';
import { PathsExplorer } from '@nestjs/core/router/paths-explorer.js';
import { RoutePathFactory } from '@nestjs/core/router/route-path-factory.js';
import type { FastifyAdapter } from '@nestjs/platform-fastify';
import { RoleRoute } from './role-route.js';
import { EXACT_ROUTES, HTTP_ROLES, ROLE_PREFIXES, type HttpRole, type Role } from './roles.js';
import { UNVERSIONED_ROUTES } from './unversioned.js';

export function routeOwners(path: string): readonly HttpRole[] {
  if (UNVERSIONED_ROUTES.includes(path)) return ['generic'];
  const exact = EXACT_ROUTES.get(path);
  if (exact) return [exact];
  return HTTP_ROLES.filter((role) =>
    ROLE_PREFIXES[role].some((prefix) => path === prefix || path.startsWith(`${prefix}/`)),
  );
}

function assertOwnership(
  subject: string,
  role: Role,
  path: string,
  selectedRoles: readonly Role[],
): void {
  const owners = routeOwners(path);
  if (owners.length !== 1 || owners[0] !== role) {
    throw new Error(
      `${subject}: role ${role} cannot own ${path} (owners: ${owners.join(', ') || 'none'})`,
    );
  }
  if (selectedRoles.length > 0 && !selectedRoles.includes(role)) {
    throw new Error(`${subject}: role ${role} is disabled on this instance`);
  }
}

// Call before Nest builds the app, so that no route is registered unseen. The returned function
// checks the controllers and must run before `app.init()` registers their routes.
export function guardRouteOwnership(
  adapter: FastifyAdapter,
  selectedRoles: readonly Role[],
): (modules: ModulesContainer) => void {
  const controllerRoutes = new Map<string, Role>();

  adapter.getInstance().addHook('onRoute', ({ method, url, config }) => {
    for (const verb of [method].flat()) {
      // The CORS preflight catch-all of @fastify/cors.
      if (verb === 'OPTIONS' && url === '*') continue;
      const role =
        config?.role ??
        controllerRoutes.get(`${verb} ${url}`) ??
        // Fastify adds HEAD to every GET route; Nest's `@All` registers a list of methods.
        (verb === 'HEAD' ? controllerRoutes.get(`GET ${url}`) : undefined) ??
        controllerRoutes.get(`ALL ${url}`);
      if (role) assertOwnership(`${verb} ${url}`, role, url, selectedRoles);
      else if (selectedRoles.length > 0) throw new Error(`${verb} ${url} must declare a role`);
    }
  });

  return (modules) => {
    const explorer = new PathsExplorer(new MetadataScanner());
    const pathFactory = new RoutePathFactory(new ApplicationConfig());
    for (const { controllers, metatype: moduleType } of modules.values()) {
      const modulePath = (Reflect.getMetadata(MODULE_PATH + modules.applicationId, moduleType) ??
        Reflect.getMetadata(MODULE_PATH, moduleType) ??
        '') as string;

      for (const { metatype } of controllers.values()) {
        if (!metatype) continue;
        const role = Reflect.getOwnMetadata(RoleRoute, metatype) as Role | undefined;
        if (!role) {
          if (selectedRoles.length > 0) throw new Error(`${metatype.name} must declare a role`);
          continue;
        }
        const prototype = metatype.prototype as object;
        const controllerPaths = Reflect.getMetadata(PATH_METADATA, metatype) as string | string[];
        for (const method of explorer.scanForPaths(prototype, prototype)) {
          for (const ctrlPath of [controllerPaths].flat()) {
            for (const methodPath of method.path) {
              for (const path of pathFactory.create({ modulePath, ctrlPath, methodPath })) {
                assertOwnership(metatype.name, role, path, selectedRoles);
                const url = adapter.normalizePath(path);
                controllerRoutes.set(`${RequestMethod[method.requestMethod]} ${url}`, role);
              }
            }
          }
        }
      }
    }
  };
}
