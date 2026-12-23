import { Global, Module } from '@nestjs/common';
import { CONFIG, type MonetaConfig } from '../config/index.js';
import type { MetricsRegistry } from '../metrics/counters.js';
import { METRICS } from '../metrics/metrics.module.js';
import { OutboundClient } from './client.js';

export const OUTBOUND_CLIENT = Symbol('OUTBOUND_CLIENT');

@Global()
@Module({
  providers: [
    {
      provide: OUTBOUND_CLIENT,
      inject: [CONFIG, METRICS],
      useFactory: (config: MonetaConfig, metrics: MetricsRegistry) =>
        new OutboundClient(config, metrics),
    },
  ],
  exports: [OUTBOUND_CLIENT],
})
export class OutboundModule {}
