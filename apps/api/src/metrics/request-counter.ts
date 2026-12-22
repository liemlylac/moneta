import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { CounterLabels, MetricsRegistry } from './counters.js';

export function registerRequestCounter(app: NestFastifyApplication, registry: MetricsRegistry) {
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onResponse', (_request, reply, done) => {
      const status = `${String(Math.floor(reply.statusCode / 100))}xx`;
      type Status = CounterLabels<'http_requests_total'>['status'];
      registry.increment('http_requests_total', { status: status as Status });
      done();
    });
}
