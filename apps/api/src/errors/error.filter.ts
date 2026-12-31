import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { AbstractHttpAdapter } from '@nestjs/core';
import type { ServerResponse } from 'node:http';
import { reportException } from '../telemetry/error-reporting.js';
import { errorResponse } from './error-response.js';
import type { ErrorLogger } from './safe-error-logger.js';

// A FastifyReply, or the raw response when Nest middleware failed.
type Response = ServerResponse | { raw: ServerResponse };

@Catch()
export class ErrorFilter implements ExceptionFilter {
  constructor(
    private readonly adapter: AbstractHttpAdapter,
    private readonly logger: ErrorLogger,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    this.send(exception, status, host.switchToHttp().getResponse<Response>());
  }

  send(exception: unknown, status: number, response: Response): void {
    if (this.adapter.isHeadersSent(response)) {
      // No envelope can follow; cut the connection so a partial body does not look complete.
      const raw = 'raw' in response ? response.raw : response;
      if (!raw.writableEnded) raw.destroy();
      this.logger.error(exception);
      reportException(exception);
      return;
    }
    const answer = errorResponse(status);
    this.adapter.setHeader(response, 'Content-Type', 'application/json; charset=utf-8');
    this.adapter.reply(response, answer.body, answer.status);
    if (answer.body.error.code === 'internal_error') {
      this.logger.error(exception);
      reportException(exception);
    }
  }
}
