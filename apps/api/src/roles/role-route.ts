import { SetMetadata } from '@nestjs/common';
import type { Role } from './roles.js';

export const RoleRoute = (role: Role): ClassDecorator => SetMetadata(RoleRoute, role);
