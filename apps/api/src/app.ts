import 'reflect-metadata';
import type { LoggerService, ModuleMetadata } from '@nestjs/common';
import { ModulesContainer, NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { AppModule } from './app.module.js';
import { ErrorFilter } from './errors/error.filter.js';
import { safeErrorLogger } from './errors/safe-error-logger.js';
import { GenericModule } from './modules/generic/generic.module.js';
import { getSelectedRoles } from './roles/build-role-modules.js';
import { guardRouteOwnership } from './roles/check-route-ownership.js';

export async function createApp(
  options: {
    logger?: LoggerService | false;
    modules?: ModuleMetadata['imports'];
  } = {},
): Promise<NestFastifyApplication> {
  const adapter: FastifyAdapter = new FastifyAdapter({
    trustProxy: false,
    // Bad URLs and over-long parameters are answered before Nest and would echo the URL.
    frameworkErrors: (error: FastifyError, _request: FastifyRequest, reply: FastifyReply) => {
      filter.send(error, error.statusCode ?? 500, reply);
    },
  });
  const filter = new ErrorFilter(adapter, options.logger || safeErrorLogger);
  const imports = options.modules ?? [];
  const selectedRoles = getSelectedRoles(imports);
  const checkControllers = guardRouteOwnership(adapter, selectedRoles);
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(selectedRoles.length === 0 ? [GenericModule, ...imports] : imports),
    adapter,
    { logger: options.logger ?? false, abortOnError: false },
  );
  app.useGlobalFilters(filter);
  try {
    checkControllers(app.get(ModulesContainer));
    await app.init();
  } catch (error) {
    await app.close();
    throw error;
  }
  return app;
}
