import {
  Body,
  Controller,
  Get,
  HttpException,
  Module,
  Param,
  Post,
  Res,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { resetLogSink, setLogSink, type LogEntry } from '@moneta/observability';
import type { FastifyReply } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { errorResponse } from '../src/errors/error-response.js';
import { safeErrorLogger } from '../src/errors/safe-error-logger.js';

const SECRET = 'secret-value';
const thrown = new Error(SECRET);

@Controller('probe')
class ProbeController {
  @Post()
  echo(@Body() body: unknown) {
    return body;
  }

  @Get('item/:id')
  item(@Param('id') id: string) {
    return { id };
  }

  @Get('crash')
  crash() {
    throw thrown;
  }

  @Get('teapot')
  teapot() {
    throw new HttpException(SECRET, 418);
  }

  @Get('partial')
  partial(@Res() reply: FastifyReply) {
    reply.raw.writeHead(200);
    reply.raw.write('partial');
    throw thrown;
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(() => {
        throw thrown;
      })
      .forRoutes('probe/middleware');
  }
}

const envelope = (code: string, message: string, retryable = false) => ({
  error: { code, message, retryable },
});
const malformed = envelope('malformed_request', 'Malformed request');

describe('error envelope', () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const close of closers.splice(0)) await close();
  });

  async function start() {
    const logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const app = await createApp({ modules: [ProbeModule], logger });
    closers.push(() => app.close());
    return { app, logger };
  }

  const post = (payload: string, type = 'application/json') =>
    ({ method: 'POST', url: '/probe', headers: { 'content-type': type }, payload }) as const;
  const get = (url: string) => ({ method: 'GET', url }) as const;
  const notFound = envelope('not_found', 'Resource not found');

  it.each([
    ['malformed JSON', 400, post(`{"${SECRET}`), malformed],
    ['bad URL', 400, get(`/probe/item/${SECRET}%zz`), malformed],
    ['long parameter', 414, get(`/probe/item/${'a'.repeat(101)}`), malformed],
    ['too large body', 413, post(`"${'a'.repeat(1_100_000)}"`), malformed],
    ['unsupported media type', 415, post(SECRET, `application/${SECRET}`), malformed],
    ['unknown route', 404, get(`/${SECRET}`), notFound],
    ['status outside the table', 418, get('/probe/teapot'), malformed],
  ] as const)('answers %s with %i', async (_name, status, request, body) => {
    const { app, logger } = await start();
    const response = await app.inject(request);
    expect(response.statusCode).toBe(status);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.json()).toEqual(body);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it.each(['/probe/crash', '/probe/middleware'])(
    'answers an unknown exception at %s with a logged 500',
    async (url) => {
      const { app, logger } = await start();
      const response = await app.inject(url);
      expect(response.statusCode).toBe(500);
      expect(response.headers['content-type']).toContain('application/json');
      expect(response.json()).toEqual(envelope('internal_error', 'Internal server error', true));
      expect(logger.error).toHaveBeenCalledExactlyOnceWith(thrown);
    },
  );

  it('cuts a started response and logs the exception', async () => {
    const { app, logger } = await start();
    await app.listen(0, '127.0.0.1');
    await expect(
      fetch(`${await app.getUrl()}/probe/partial`, { signal: AbortSignal.timeout(2000) }).then(
        (response) => response.text(),
      ),
    ).rejects.toThrow('terminated');
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(thrown);
  });

  it.each([undefined, false] as const)(
    'reports a 500 without exception text when the logger is %s',
    async (logger) => {
      const entries: LogEntry[] = [];
      setLogSink((entry) => entries.push(entry));
      try {
        const app = await createApp({
          modules: [ProbeModule],
          ...(logger === undefined ? {} : { logger }),
        });
        closers.push(() => app.close());
        await app.inject('/probe/crash');
      } finally {
        resetLogSink();
      }
      expect(entries).toEqual([
        { level: 'error', message: 'request.failed Error unknown', context: {} },
      ]);
    },
  );
});

it.each([
  [401, 401, 'unauthorized', false],
  [403, 403, 'forbidden', false],
  [409, 409, 'conflict', false],
  [422, 422, 'unknown_format', true],
  [429, 429, 'rate_limited', true],
  [503, 503, 'disabled', true],
  [500, 500, 'internal_error', true],
  [502, 500, 'internal_error', true],
  [302, 500, 'internal_error', true],
])('maps status %i to %i %s', (input, status, code, retryable) => {
  const response = errorResponse(input);
  expect(response.status).toBe(status);
  expect(response.body.error).toMatchObject({ code, retryable });
  expect(response.body.error.message).not.toBe('');
});

it.each([
  [new TypeError(SECRET), 'TypeError unknown'],
  [Object.assign(new Error(SECRET), { code: 'ECONNREFUSED' }), 'Error ECONNREFUSED'],
  [Object.assign(new Error(SECRET), { code: SECRET }), 'Error unknown'],
  [SECRET, 'Error unknown'],
])('logs only the class and code of %s', (exception, summary) => {
  const sink = vi.fn();
  setLogSink(sink);
  try {
    safeErrorLogger.error(exception);
  } finally {
    resetLogSink();
  }
  expect(sink).toHaveBeenCalledExactlyOnceWith({
    level: 'error',
    message: `request.failed ${summary}`,
    context: {},
  });
});
