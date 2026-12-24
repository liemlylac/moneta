import { Module } from '@nestjs/common';
import { DiscoveryController } from '../../discovery/discovery.controller.js';
import { RootController } from '../../discovery/root.controller.js';
import { HealthController } from '../../health/health.controller.js';

@Module({ controllers: [HealthController, RootController], providers: [DiscoveryController] })
export class GenericModule {}
