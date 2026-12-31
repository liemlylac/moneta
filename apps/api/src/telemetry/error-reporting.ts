import { createSentryOptions, type SentryEventLike } from '@moneta/observability';
import { captureException } from '@sentry/core';
import {
  createTransport,
  createStackParser,
  uuid4,
  initAndBind,
  type DataCategory,
  type ErrorEvent,
  type EventDropReason,
  type Exception,
} from '@sentry/core';
import { nodeStackLineParser, ServerRuntimeClient } from '@sentry/core/server';
import type { MonetaConfig } from '../config/schema.js';
import type { MetricsRegistry } from '../metrics/counters.js';
import type { OutboundClient } from '../outbound/client.js';
import { errorReportingEndpoint } from '../outbound/purposes.js';
import { describeError } from './messages.js';

const parseStack = createStackParser(nodeStackLineParser());
let reportingEnabled = false;
let reportingMetrics: MetricsRegistry | undefined;

export function reportException(error: unknown): void {
  if (!reportingEnabled) return;
  try {
    captureException(error);
  } catch {
    reportingMetrics?.increment('error_reports_dropped_total');
    return;
  }
}

function exceptionValues(error: unknown): Exception[] {
  const values: Exception[] = [];
  const seen = new Set<Error>();
  while (error instanceof Error && !seen.has(error)) {
    seen.add(error);
    const { errorClass, code } = describeError(error);
    const header = `${error.name}: ${error.message}\n`;
    const stack = error.stack;
    const frames =
      typeof stack === 'string' && stack.startsWith(header)
        ? parseStack(stack.slice(header.length))
            .filter(
              (frame) =>
                !/[A-Za-z0-9_-]{43}/.test(`${frame.filename ?? ''} ${frame.function ?? ''}`),
            )
            .map(({ filename, function: fn, lineno, colno }) => ({
              ...(filename === undefined ? {} : { filename }),
              ...(fn === undefined ? {} : { function: fn }),
              ...(lineno === undefined ? {} : { lineno }),
              ...(colno === undefined ? {} : { colno }),
            }))
        : [];
    values.push({
      type: errorClass,
      value: code,
      ...(frames.length ? { stacktrace: { frames } } : {}),
    });
    error = Object.getOwnPropertyDescriptor(error, 'cause')?.value;
  }
  if (values.length && error !== undefined && !(error instanceof Error)) {
    const { errorClass, code } = describeError(error);
    values.push({ type: errorClass, value: code });
  }
  return values.reverse();
}

export function initErrorReporting(
  config: Pick<MonetaConfig, 'observability'>,
  outboundClient: Pick<OutboundClient, 'request'>,
  metrics: MetricsRegistry,
) {
  const { dsn, environment } = config.observability.error_reporting;
  reportingEnabled = dsn !== null;
  reportingMetrics = metrics;
  if (dsn === null) return;
  const endpoint = errorReportingEndpoint(dsn);
  if (!endpoint) return;
  const options = createSentryOptions({
    dsn,
    environment: environment ?? 'production',
    tracesSampleRate: 0,
  });
  const approved = new WeakMap<object, ErrorEvent & { event_id: string }>();

  class ReportingClient extends ServerRuntimeClient {
    override recordDroppedEvent(_reason: EventDropReason, category: DataCategory, count = 1): void {
      if (category === 'error') {
        for (let i = 0; i < count; i++) metrics.increment('error_reports_dropped_total');
      }
    }
  }

  return initAndBind(ReportingClient, {
    ...options,
    integrations: [],
    stackParser: () => [],
    maxBreadcrumbs: 0,
    sendClientReports: false,
    beforeBreadcrumb: () => null,
    beforeSend: (event, hint) => {
      const values = exceptionValues(hint.originalException);
      if (!values.length) return null;
      const clean = {
        type: undefined,
        event_id:
          event.event_id && /^[0-9a-f]{32}$/.test(event.event_id) ? event.event_id : uuid4(),
        exception: { values },
      };
      const scrubbed = options.beforeSend(
        clean as unknown as SentryEventLike,
      ) as unknown as typeof clean;
      approved.set(scrubbed, { ...scrubbed });
      return scrubbed;
    },
    transport: (transportOptions) => {
      const transport = createTransport(transportOptions, async ({ body }) => {
        const result = await outboundClient.request({
          purpose: 'error_reporting',
          url: endpoint.href,
          expectedPath: endpoint.pathname,
          method: 'POST',
          headers: { 'content-type': 'application/x-sentry-envelope' },
          body: typeof body === 'string' ? body : new Uint8Array(body),
        });
        if (result.status < 200 || result.status >= 300) throw new Error('Report delivery failed');
        return { statusCode: result.status };
      });
      return {
        flush: (timeout) => transport.flush(timeout),
        send: (envelope) => {
          const item = envelope[1].find(([header]) => header.type === 'event');
          const original = item?.[1];
          const payload = typeof original === 'object' ? approved.get(original) : undefined;
          if (!payload) {
            metrics.increment('error_reports_dropped_total');
            return Promise.resolve({});
          }
          return transport.send([
            { event_id: payload.event_id, sent_at: new Date().toISOString() },
            [[{ type: 'event' }, payload]],
          ]);
        },
      };
    },
  });
}
