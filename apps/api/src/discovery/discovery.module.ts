import { Module } from '@nestjs/common';
import { DiscoveryController } from './discovery.controller.js';
import { RootController } from './root.controller.js';

@Module({ controllers: [DiscoveryController, RootController] })
export class DiscoveryModule {}
