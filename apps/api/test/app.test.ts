import { Controller, Get, Injectable, Module, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { AppModule } from '../src/app.module.js';

@Injectable()
class Counter {
  count = 0;
}

@Controller('probe')
class ProbeController {
  constructor(private readonly counter: Counter) {}

  @Get()
  probe(@Req() request: FastifyRequest) {
    return { count: ++this.counter.count, ip: request.ip };
  }
}

@Module({ controllers: [ProbeController], providers: [Counter] })
class ProbeModule {}

it('registers only the supplied imports', () => {
  expect(AppModule.register([ProbeModule])).toEqual({ module: AppModule, imports: [ProbeModule] });
  expect(AppModule.register()).toEqual({ module: AppModule, imports: [] });
});

it('initialises independent providers without listening or trusting forwarded IPs', async ({
  onTestFinished,
}) => {
  const first = await createApp({ modules: [ProbeModule] });
  onTestFinished(() => first.close());
  const second = await createApp({ modules: [ProbeModule] });
  onTestFinished(() => second.close());
  for (const [app, count] of [
    [first, 1],
    [first, 2],
    [second, 1],
  ] as const) {
    expect(app.getHttpAdapter().getInstance().server.listening).toBe(false);
    const response = await app.inject({
      url: '/probe',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '192.0.2.1' },
    });
    expect(response.json()).toEqual({ count, ip: '127.0.0.1' });
  }
});

it('reports provider failures to the caller and supplied logger', async () => {
  const logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const failure = new Error('provider failed');
  @Module({
    providers: [
      {
        provide: 'broken',
        useFactory: () => {
          throw failure;
        },
      },
    ],
  })
  class BrokenModule {}
  await expect(createApp({ modules: [BrokenModule], logger })).rejects.toBe(failure);
  expect(logger.error).toHaveBeenCalled();
});
