import { Controller, Get } from '@nestjs/common';

export const HEALTH_PATH = '/_moneta/health';

@Controller(HEALTH_PATH)
export class HealthController {
  @Get()
  check() {
    return { status: 'ok' };
  }
}
