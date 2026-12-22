import { MODULE_PATH, PATH_METADATA } from '@nestjs/common/internal';
import { ApplicationConfig, MetadataScanner, type ModulesContainer } from '@nestjs/core';
import { PathsExplorer } from '@nestjs/core/router/paths-explorer.js';
import { RoutePathFactory } from '@nestjs/core/router/route-path-factory.js';
import { RoleRoute } from './role-route.js';
import { HTTP_ROLES, ROLE_PREFIXES, type Role } from './roles.js';
import { UNVERSIONED_ROUTES } from './unversioned.js';

export function checkRouteOwnership(
  modules: ModulesContainer,
  selectedRoles: readonly Role[],
): void {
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
      if (!HTTP_ROLES.some((httpRole) => httpRole === role)) {
        throw new Error(`${metatype.name}: role ${role} owns no HTTP routes`);
      }
      const prototype = metatype.prototype as object;
      const controllerPaths = Reflect.getMetadata(PATH_METADATA, metatype) as string | string[];
      const methods = explorer.scanForPaths(prototype, prototype);
      const paths = [controllerPaths]
        .flat()
        .flatMap((ctrlPath) =>
          methods.flatMap(({ path }) =>
            path.flatMap((methodPath) => pathFactory.create({ modulePath, ctrlPath, methodPath })),
          ),
        );
      for (const path of paths) {
        const owners = HTTP_ROLES.filter((owner) =>
          ROLE_PREFIXES[owner].some((prefix) => path === prefix || path.startsWith(`${prefix}/`)),
        );
        if (UNVERSIONED_ROUTES.includes(path)) owners.push('generic');
        if (owners.length !== 1 || owners[0] !== role) {
          throw new Error(
            `${metatype.name}: role ${role} cannot own ${path} (owners: ${owners.join(', ') || 'none'})`,
          );
        }
      }
      if (selectedRoles.length > 0 && !selectedRoles.includes(role)) {
        throw new Error(`${metatype.name}: role ${role} is disabled on this instance`);
      }
    }
  }
}
