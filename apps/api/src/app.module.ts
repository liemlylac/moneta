import { Module, type DynamicModule, type ModuleMetadata } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';

@Module({ controllers: [HealthController] })
export class AppModule {
  static register(imports: ModuleMetadata['imports'] = []): DynamicModule {
    return { module: AppModule, imports };
  }
}
