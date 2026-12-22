import { Controller, Get } from '@nestjs/common';
import { RoleRoute } from '../roles/role-route.js';

export const HEALTH_PATH = '/_moneta/health';

@RoleRoute('generic')
@Controller(HEALTH_PATH)
export class HealthController {
  @Get()
  check() {
    return { status: 'ok' };
  }
}
