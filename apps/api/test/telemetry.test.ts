import { resetLogSink, setLogSink, type LogSink } from '@moneta/observability';
import { afterEach, expect, it, vi } from 'vitest';
import { HttpException } from '@nestjs/common';
import { createApp } from '../src/app.js';
import { ConfigError } from '../src/config/errors.js';
import { logEvent } from '../src/telemetry/log-event.js';
import { describeError, LOG_MESSAGES } from '../src/telemetry/messages.js';
import { installLogSink, MonetaLogger } from '../src/telemetry/moneta-logger.js';

const SECRET = 'b'.repeat(43);
const ID = '0194776c-1434-7231-9eae-0e538b5cea11';
const config = { level: 'info', format: 'json', modules: {} } as const;

afterEach(() => {
  resetLogSink();
  vi.restoreAllMocks();
});

it('describes known errors and falls back for foreign errors and accessor codes', () => {
  class CustomError extends Error {}
  const error = Object.assign(new TypeError(SECRET), { name: SECRET, code: 'ECONNREFUSED' });
  const getter = vi.fn(() => SECRET);
  const custom = Object.defineProperty(new CustomError(SECRET), 'code', { get: getter });
  expect(describeError(error)).toEqual({ errorClass: 'TypeError', code: 'ECONNREFUSED' });
  for (const value of [custom, null, SECRET, { code: 'ECONNREFUSED' }]) {
    expect(describeError(value)).toEqual({ errorClass: 'Error', code: 'unknown' });
  }
  expect(getter).not.toHaveBeenCalled();
  expect(describeError(new HttpException(SECRET, 400)).errorClass).toBe('HttpException');
  expect(describeError(Object.create(ConfigError.prototype)).errorClass).toBe('ConfigError');
});

it('uses a fixed event catalog and validates each context field independently', () => {
  expect(LOG_MESSAGES).toHaveLength(7);
  expect(Object.isFrozen(LOG_MESSAGES)).toBe(true);
  const sink = vi.fn<LogSink>();
  setLogSink(sink);
  const timestamp = '2026-12-22T01:02:03.456Z';
  const context = { record_id: ID, device_id: ID, seq: 0, epoch: 2, timestamp, other: SECRET };
  logEvent('info', 'boot.started', { context });
  // @ts-expect-error Only catalog messages are accepted.
  logEvent('warn', SECRET, {
    context: {
      space_id: SECRET,
      author_device_id: 7,
      seq: -1,
      epoch: 0.5,
      timestamp: '2026-02-31T00:00:00Z',
    },
  });
  logEvent('info', 'boot.stopped', { context: { timestamp: 1798000000000 } });
  // @ts-expect-error Untyped callers also have their level validated.
  logEvent(SECRET, 'boot.started');
  expect(sink.mock.calls).toEqual([
    [
      {
        level: 'info',
        message: 'boot.started',
        context: { record_id: ID, device_id: ID, seq: 0, epoch: 2, timestamp },
      },
    ],
    [{ level: 'warn', message: 'framework.event', context: {} }],
    [{ level: 'info', message: 'boot.stopped', context: { timestamp: 1798000000000 } }],
  ]);
});

it('validates the operational fields by the shared value rules', () => {
  const sink = vi.fn<LogSink>();
  setLogSink(sink);
  const context = {
    method: 'GET',
    route: '/_moneta/health',
    status: 503,
    duration_ms: 1.5,
    purpose: 'pusher',
    reason: 'host_not_allowed',
  };
  logEvent('info', 'boot.started', { context });
  logEvent('info', 'boot.started', {
    context: {
      method: SECRET,
      route: '/sync?token=1',
      status: 42,
      duration_ms: -1,
      purpose: `Bearer ${SECRET}`,
      reason: 'free text',
    },
  });
  expect(sink.mock.calls.map(([entry]) => entry.context)).toEqual([context, {}]);
});

it.each(['json', 'text'] as const)('serializes only approved fields as %s', (format) => {
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  installLogSink(config, format === 'text' ? { format } : undefined);
  const error = Object.assign(new Error(SECRET, { cause: new Error(SECRET) }), {
    stack: SECRET,
    name: SECRET,
    code: SECRET,
  });
  logEvent('error', 'request.failed', { error, context: { record_id: ID, space_id: SECRET } });
  new MonetaLogger(config).error(SECRET, error, SECRET, SECRET);
  const lines = output.mock.calls.map(([line]) => line);
  output.mockRestore();
  const entries = [
    { level: 'error', message: 'request.failed Error unknown', context: { record_id: ID } },
    { level: 'error', message: 'framework.event Error unknown', context: {} },
  ];
  expect(lines).toEqual(
    entries.map(({ level, message, context }) =>
      format === 'json'
        ? `${JSON.stringify({ level, message, context })}\n`
        : `[${level}] ${message} ${JSON.stringify(context)}\n`,
    ),
  );
  expect(lines.join('')).not.toContain(SECRET);
});

it('applies instance thresholds and exact Nest context overrides at every level', () => {
  const sink = vi.fn<LogSink>();
  setLogSink(sink);
  const logger = new MonetaLogger(
    { ...config, modules: { sync: 'error', keys: 'info' } },
    { level: 'warn', modules: { sync: 'debug' } },
  );
  logger.log(SECRET);
  logger.debug(SECRET, 'constructor');
  logger.debug(SECRET, 'sync');
  logger.verbose(SECRET, 'sync');
  logger.log(SECRET, 'keys');
  logger.warn(SECRET);
  logger.error(new RangeError(SECRET), SECRET, 'keys');
  logger.fatal(SECRET);
  expect(sink.mock.calls.map(([entry]) => entry)).toEqual([
    ...(['debug', 'debug', 'info', 'warn'] as const).map((level) => ({
      level,
      message: 'framework.event',
      context: {},
    })),
    { level: 'error', message: 'framework.event RangeError unknown', context: {} },
    { level: 'error', message: 'framework.event', context: {} },
  ]);
});

it('emits no access log for a request even at debug level', async () => {
  const sink = vi.fn<LogSink>();
  setLogSink(sink);
  const app = await createApp({ logger: new MonetaLogger({ ...config, level: 'debug' }) });
  try {
    expect(sink).toHaveBeenCalled();
    // A real pino logger has a level and writes to stdout past the sink.
    expect(app.getHttpAdapter().getInstance().log).not.toHaveProperty('level');
    sink.mockClear();
    expect((await app.inject('/_moneta/health')).statusCode).toBe(200);
    expect(sink).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});
