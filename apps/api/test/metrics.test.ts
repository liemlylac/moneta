import { Module } from '@nestjs/common';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { HEALTH_PATH } from '../src/health/health.controller.js';
import { createMetricsRegistry } from '../src/metrics/counters.js';
import { METRICS, MetricsModule } from '../src/metrics/metrics.module.js';
import { registerRequestCounter } from '../src/metrics/request-counter.js';

it('counts per label set in isolated registries', () => {
  const [first, second] = [createMetricsRegistry(), createMetricsRegistry()];
  const entry = '*.example.com:8448';
  first.increment('outbound_requests_total', { purpose: 'pusher', entry, status: '2xx' });
  first.increment('outbound_requests_total', { status: '2xx', entry, purpose: 'pusher' });
  first.increment('outbound_requests_total', { purpose: 'pusher', entry, status: 'error' });
  first.increment('outbound_refused_total', { purpose: 'sso', reason: 'blocked_address' });
  first.increment('storage_errors_total', { kind: 'conflict' });
  first.increment('error_reports_dropped_total');
  expect(first.snapshot().map(({ name, labels, value }) => [name, labels, value])).toEqual([
    ['outbound_requests_total', { purpose: 'pusher', entry, status: '2xx' }, 2],
    ['outbound_requests_total', { purpose: 'pusher', entry, status: 'error' }, 1],
    ['outbound_refused_total', { purpose: 'sso', reason: 'blocked_address' }, 1],
    ['storage_errors_total', { kind: 'conflict' }, 1],
    ['error_reports_dropped_total', {}, 1],
  ]);
  expect(second.snapshot()).toEqual([]);
  const [taken, before] = [first.snapshot(), structuredClone(first.snapshot())];
  taken[0]!.value = 9;
  taken[0]!.labels.purpose = 'changed';
  expect(first.snapshot()).toEqual(before);
});

it('neither typechecks nor counts an unknown name or a wrong label', () => {
  const registry = createMetricsRegistry();
  const outbound = { purpose: 'pusher', status: '2xx' } as const;
  // @ts-expect-error unknown counter name
  registry.increment('unknown_total');
  // @ts-expect-error inherited object key is not a counter
  registry.increment('toString');
  // @ts-expect-error value outside the closed list
  registry.increment('storage_errors_total', { kind: 'secret' });
  // @ts-expect-error unknown label
  registry.increment('http_requests_total', { status: '2xx', path: '/secret' });
  // @ts-expect-error this counter takes no labels
  registry.increment('error_reports_dropped_total', { kind: 'conflict' });
  // @ts-expect-error entry is required
  registry.increment('outbound_requests_total', outbound);
  for (const entry of ['', 'https://a.example', 'a.example/p', 'a?q', 'a#f', 'u@a', 'a b']) {
    registry.increment('outbound_requests_total', { ...outbound, entry });
  }
  expect(registry.snapshot()).toEqual([]);
});

@Module({ providers: [{ provide: 'probe', useFactory: (m: unknown) => m, inject: [METRICS] }] })
class ProbeModule {}

it('provides the registry globally, and only through forRoot', async () => {
  const registry = createMetricsRegistry();
  const app = await createApp({ modules: [MetricsModule.forRoot(registry), ProbeModule] });
  expect(app.get('probe')).toBe(registry);
  await app.close();
  await expect(createApp({ modules: [ProbeModule] })).rejects.toThrow('METRICS');
});

it('counts only the status class of a request and logs nothing', async ({ onTestFinished }) => {
  const logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const app = await createApp({ logger });
  onTestFinished(() => app.close());
  const registry = createMetricsRegistry();
  registerRequestCounter(app, registry);
  Object.values(logger).forEach((log) => log.mockClear());
  const writes = [process.stdout, process.stderr].map((stream) => vi.spyOn(stream, 'write'));
  onTestFinished(() => void vi.restoreAllMocks());
  await app.inject({ url: `${HEALTH_PATH}?token=s3cret` });
  await app.inject({ url: '/s3cret?token=s3cret' });
  for (const log of [...Object.values(logger), ...writes]) expect(log).not.toHaveBeenCalled();
  expect(registry.snapshot()).toEqual([
    { name: 'http_requests_total', labels: { status: '2xx' }, value: 1 },
    { name: 'http_requests_total', labels: { status: '4xx' }, value: 1 },
  ]);
  expect(() => {
    registerRequestCounter(app, registry);
  }).toThrow('addHook');
});
