import { Module } from '@nestjs/common';
import { DiscoveryModule } from '../../discovery/discovery.module.js';
import { HealthController } from '../../health/health.controller.js';

@Module({ imports: [DiscoveryModule], controllers: [HealthController] })
export class GenericModule {}
