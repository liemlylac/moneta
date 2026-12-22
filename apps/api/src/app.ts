import 'reflect-metadata';
import {
  Catch,
  NotFoundException,
  type ArgumentsHost,
  type ExceptionFilter,
  type LoggerService,
  type ModuleMetadata,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyReply } from 'fastify';
import { AppModule } from './app.module.js';

@Catch(NotFoundException)
class NotFoundFilter implements ExceptionFilter {
  catch(_error: NotFoundException, host: ArgumentsHost) {
    return host
      .switchToHttp()
      .getResponse<FastifyReply>()
      .code(404)
      .send({
        error: { code: 'not_found', message: 'Resource not found', retryable: false },
      });
  }
}

export async function createApp(
  options: {
    logger?: LoggerService | false;
    modules?: ModuleMetadata['imports'];
  } = {},
): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(options.modules),
    new FastifyAdapter({ trustProxy: false }),
    { logger: options.logger ?? false, abortOnError: false },
  );
  app.useGlobalFilters(new NotFoundFilter());
  await app.init();
  return app;
}
