import { addBreadcrumb, captureException, getClient, withScope } from '@sentry/core';
import { Socket } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { monetaConfigSchema } from '../src/config/schema.js';
import { createMetricsRegistry } from '../src/metrics/counters.js';
import { OutboundClient } from '../src/outbound/client.js';
import { errorReportingEndpoint, withDerivedHosts } from '../src/outbound/purposes.js';
import { initErrorReporting, reportException } from '../src/telemetry/error-reporting.js';

const dsn = 'https://public@report.example:8443/42';
const config = (value: string | null = dsn) =>
  monetaConfigSchema.parse({
    server: { server_name: 'moneta.example' },
    storage: { driver: 'memory' },
    observability: { error_reporting: { dsn: value } },
  });
const response = { status: 200, headers: {}, body: Buffer.alloc(0), redirected: false };
afterEach(() => {
  getClient()?.dispose();
  vi.restoreAllMocks();
});

it('does not initialise the SDK without a DSN', () => {
  const previous = getClient();
  expect(
    initErrorReporting(config(null), { request: vi.fn() }, createMetricsRegistry()),
  ).toBeUndefined();
  expect(getClient()).toBe(previous);
});

it('delivers a scrubbed envelope without a socket', async () => {
  const connections = vi.spyOn(Socket.prototype, 'connect');
  const request = vi.fn<OutboundClient['request']>().mockResolvedValue(response);
  const metrics = createMetricsRegistry();
  const client = initErrorReporting(config(), { request }, metrics);
  const secret = 'a'.repeat(43);
  const cause = Object.assign(new TypeError(secret), { name: secret, code: secret });
  cause.stack = `${secret}: ${secret}\n    at cause (/src/cause.ts:3:4)`;
  const error = Object.assign(
    new Error(
      `private ${secret}\n    at ${secret} (/src/secret.ts:1:2)\n    at fake (/src/fake.ts:1:2)`,
      { cause },
    ),
    { code: 'ENOENT', custom: secret },
  );
  error.stack = `Error: ${error.message}\n    at actual (/src/actual.ts:5:6)`;
  withScope((scope) => {
    addBreadcrumb({ message: secret });
    scope.addAttachment({ filename: secret, data: secret });
    scope.setContext('private', { secret });
    captureException(error, { extra: { secret }, tags: { secret }, user: { id: secret } });
  });
  await client?.flush(1000);
  expect(request).toHaveBeenCalledOnce();
  const input = request.mock.calls[0]?.[0];
  expect(input).toMatchObject({
    purpose: 'error_reporting',
    expectedPath: '/api/42/envelope/',
    url: 'https://report.example:8443/api/42/envelope/?sentry_version=7&sentry_key=public',
  });
  const body = Buffer.from(input?.body ?? '').toString();
  expect(body).not.toContain(secret);
  expect(body).not.toContain('/src/fake.ts');
  expect(body).not.toContain('/src/secret.ts');
  expect(JSON.parse(body.split('\n')[2] ?? '{}')).toMatchObject({
    exception: {
      values: [
        {
          type: 'TypeError',
          value: 'unknown',
          stacktrace: {
            frames: [{ filename: '/src/cause.ts', function: 'cause', lineno: 3, colno: 4 }],
          },
        },
        {
          type: 'Error',
          value: 'ENOENT',
          stacktrace: {
            frames: [{ filename: '/src/actual.ts', function: 'actual', lineno: 5, colno: 6 }],
          },
        },
      ],
    },
  });
  expect(connections).not.toHaveBeenCalled();
  expect(metrics.snapshot()).toEqual([]);
});

it.each([403, 302, 500, null])('counts failed delivery %s without throwing', async (status) => {
  const metrics = createMetricsRegistry();
  const request = vi.fn<OutboundClient['request']>();
  if (status === null) request.mockRejectedValue(new Error('refused'));
  else request.mockResolvedValue({ ...response, status });
  const client = initErrorReporting(config(), { request }, metrics);
  captureException(new Error('private'));
  await client?.flush(1000);
  expect(request).toHaveBeenCalledOnce();
  expect(metrics.snapshot()).toEqual([
    { name: 'error_reports_dropped_total', labels: {}, value: 1 },
  ]);
});

it('derives the host and fixes the envelope path independently of caller input', async () => {
  expect(withDerivedHosts(config()).error_reporting.allow).toEqual(['report.example:8443']);
  expect(withDerivedHosts(config(null)).error_reporting.allow).toEqual([]);
  expect(errorReportingEndpoint(null)).toBeNull();
  expect(() => errorReportingEndpoint('https://report.example/42')).toThrow(RangeError);
  const resolver = vi.fn();
  const client = new OutboundClient(config(), createMetricsRegistry(), { resolver });
  const input = {
    purpose: 'error_reporting' as const,
    method: 'POST',
    expectedPath: '/wrong',
    url: 'https://report.example:8443/wrong',
  };
  await expect(client.request(input)).rejects.toMatchObject({ reason: 'path_not_allowed' });
  await expect(
    client.request({ ...input, url: 'https://other.example/api/42/envelope/' }),
  ).rejects.toMatchObject({ reason: 'host_not_allowed' });
  expect(resolver).not.toHaveBeenCalled();
});

it('drops a stack without its exact header and terminates cyclic causes', async () => {
  const request = vi.fn<OutboundClient['request']>().mockResolvedValue(response);
  const client = initErrorReporting(config(), { request }, createMetricsRegistry());
  const error = new Error('message');
  error.cause = error;
  error.stack = 'Error: other\n    at fake (/src/fake.ts:1:2)';
  captureException(error);
  await client?.flush(1000);
  const body = Buffer.from(request.mock.calls[0]?.[0].body ?? '').toString();
  const event = JSON.parse(body.split('\n')[2] ?? '{}');
  expect(event.exception.values).toEqual([{ type: 'Error', value: 'unknown' }]);
});

it('drops raw events without an original error and counts the drop', async () => {
  const request = vi.fn<OutboundClient['request']>().mockResolvedValue(response);
  const metrics = createMetricsRegistry();
  const client = initErrorReporting(config(), { request }, metrics);
  client?.captureMessage('private');
  await client?.flush(1000);
  expect(request).not.toHaveBeenCalled();
  expect(metrics.snapshot()).toEqual([
    { name: 'error_reports_dropped_total', labels: {}, value: 1 },
  ]);
});

it('counts a synchronous SDK capture failure without throwing', () => {
  const metrics = createMetricsRegistry();
  const client = initErrorReporting(config(), { request: vi.fn() }, metrics);
  vi.spyOn(client!, 'captureException').mockImplementation(() => {
    throw new Error('capture failed');
  });
  expect(() => {
    reportException(new Error('private'));
  }).not.toThrow();
  expect(metrics.snapshot()).toEqual([
    { name: 'error_reports_dropped_total', labels: {}, value: 1 },
  ]);
});

it('describes every cause including a non-Error cause without its text', async () => {
  const request = vi.fn<OutboundClient['request']>().mockResolvedValue(response);
  const client = initErrorReporting(config(), { request }, createMetricsRegistry());
  const secret = 'b'.repeat(43);
  let error: Error = new TypeError('private', { cause: secret });
  for (let i = 0; i < 11; i++) error = new RangeError('private', { cause: error });
  captureException(error);
  await client?.flush(1000);
  const body = Buffer.from(request.mock.calls[0]?.[0].body ?? '').toString();
  expect(body).not.toContain(secret);
  const event = JSON.parse(body.split('\n')[2] ?? '{}');
  expect(event.exception.values).toEqual([
    { type: 'Error', value: 'unknown' },
    expect.objectContaining({ type: 'TypeError', value: 'unknown' }),
    ...Array.from({ length: 11 }, (): unknown =>
      expect.objectContaining({ type: 'RangeError', value: 'unknown' }),
    ),
  ]);
});
