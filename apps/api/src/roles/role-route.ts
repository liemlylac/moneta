import { SetMetadata } from '@nestjs/common';
import type { Role } from './roles.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    role?: Role;
  }
}

// A route registered on Fastify declares `config.role` instead. Nest middleware is invisible to the
// ownership check, so it must never answer a request under a role prefix.
export const RoleRoute = (role: Role): ClassDecorator => SetMetadata(RoleRoute, role);
