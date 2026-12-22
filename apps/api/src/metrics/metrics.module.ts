import { Module, type DynamicModule } from '@nestjs/common';
import type { MetricsRegistry } from './counters.js';

export const METRICS = Symbol('METRICS');

@Module({})
export class MetricsModule {
  static forRoot(registry: MetricsRegistry): DynamicModule {
    return {
      module: MetricsModule,
      global: true,
      providers: [{ provide: METRICS, useValue: registry }],
      exports: [METRICS],
    };
  }
}
