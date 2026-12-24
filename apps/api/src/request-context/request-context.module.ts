import { Global, Inject, Module } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { FastifyInstance } from 'fastify';
import { CONFIG } from '../config/config.module.js';
import type { MonetaConfig } from '../config/schema.js';
import { registerCors } from '../cors/register-cors.js';
import { createMaintenanceGuard, createRequestIdHook } from './hooks.js';

// Fastify hooks rather than a Nest guard, which unmatched and Fastify-registered routes skip.
@Global()
@Module({})
export class RequestContextModule {
  constructor(
    @Inject(HttpAdapterHost) host: HttpAdapterHost,
    @Inject(CONFIG) { server, cors }: MonetaConfig,
  ) {
    const fastify = host.httpAdapter.getInstance<FastifyInstance>();
    fastify.addHook('onRequest', createRequestIdHook(server.request_id_header));
    // Before the guard, so that a browser can read its 503.
    registerCors(fastify, cors);
    fastify.addHook('onRequest', createMaintenanceGuard(server));
  }
}
