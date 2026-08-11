/**
 * Sentry options, with NO dependency on `@sentry/*`.
 *
 * Why no SDK import: this package has to run on Node (api), the browser (web) and
 * Hermes (mobile) — three different SDKs. Here we only define `beforeSend`/
 * `beforeBreadcrumb`; each app calls `Sentry.init()` itself with its own SDK.
 *
 * More importantly: the scrubbing rules are written once and tested once, instead of
 * being duplicated in three places and drifting apart.
 */

import { REDACTED, scrubString, scrubValue } from './redact.js';

export interface SentryStackFrameLike {
  filename?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  /** Local variables — the easiest place for key material to leak. Always dropped. */
  vars?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface SentryExceptionValueLike {
  type?: string;
  value?: string;
  stacktrace?: { frames?: SentryStackFrameLike[] };
  [key: string]: unknown;
}

export interface SentryBreadcrumbLike {
  type?: string;
  category?: string;
  level?: string;
  message?: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface SentryRequestLike {
  url?: string;
  method?: string;
  data?: unknown;
  headers?: Record<string, string>;
  cookies?: unknown;
  query_string?: unknown;
  [key: string]: unknown;
}

export interface SentryUserLike {
  id?: string;
  email?: string;
  username?: string;
  ip_address?: string;
  [key: string]: unknown;
}

export interface SentryEventLike {
  message?: string;
  exception?: { values?: SentryExceptionValueLike[] };
  breadcrumbs?: SentryBreadcrumbLike[];
  request?: SentryRequestLike;
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  user?: SentryUserLike;
  [key: string]: unknown;
}

/** Query strings often carry tokens. Keep the path so we still know which endpoint failed. */
function stripQuery(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : `${url.slice(0, cut)}?${REDACTED}`;
}

function scrubRequest(request: SentryRequestLike): SentryRequestLike {
  const scrubbed: SentryRequestLike = {};
  if (request.url !== undefined) scrubbed.url = stripQuery(request.url);
  if (request.method !== undefined) scrubbed.method = request.method;
  // `data`, `headers`, `cookies` and `query_string` are dropped entirely:
  // the body of POST /sync/batch is ciphertext, and headers carry Authorization.
  return scrubbed;
}

function scrubException(exception: SentryExceptionValueLike): SentryExceptionValueLike {
  const frames = exception.stacktrace?.frames?.map((frame) => {
    // Drop `vars`, keep everything that locates the code.
    const { vars: _vars, ...rest } = frame;
    return rest;
  });

  return {
    ...(exception.type === undefined ? {} : { type: exception.type }),
    ...(exception.value === undefined ? {} : { value: scrubString(exception.value) }),
    ...(frames === undefined ? {} : { stacktrace: { frames } }),
  };
}

/**
 * Breadcrumbs with category `console` are a transcript of whatever went through `console.*`.
 * If a payload ever leaked, this is where it lands — so drop the whole category.
 */
export function scrubBreadcrumb(breadcrumb: SentryBreadcrumbLike): SentryBreadcrumbLike | null {
  if (breadcrumb.category === 'console') return null;

  const scrubbed: SentryBreadcrumbLike = { ...breadcrumb };
  if (breadcrumb.message !== undefined) scrubbed.message = scrubString(breadcrumb.message);
  if (breadcrumb.data !== undefined) {
    scrubbed.data = scrubValue(breadcrumb.data) as Record<string, unknown>;
  }
  if (typeof scrubbed.url === 'string') scrubbed.url = stripQuery(scrubbed.url);
  return scrubbed;
}

/** Sentry's `beforeSend`. Never returns null — a cleaned event is still useful. */
export function scrubEvent(event: SentryEventLike): SentryEventLike {
  const scrubbed: SentryEventLike = { ...event };

  if (event.message !== undefined) scrubbed.message = scrubString(event.message);

  if (event.exception?.values !== undefined) {
    scrubbed.exception = { values: event.exception.values.map(scrubException) };
  }

  if (event.breadcrumbs !== undefined) {
    scrubbed.breadcrumbs = event.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((crumb): crumb is SentryBreadcrumbLike => crumb !== null);
  }

  if (event.request !== undefined) scrubbed.request = scrubRequest(event.request);

  if (event.extra !== undefined) {
    scrubbed.extra = scrubValue(event.extra) as Record<string, unknown>;
  }
  if (event.contexts !== undefined) {
    scrubbed.contexts = scrubValue(event.contexts) as Record<string, unknown>;
  }
  if (event.tags !== undefined) {
    scrubbed.tags = scrubValue(event.tags) as Record<string, unknown>;
  }

  // Keep the user id only — email/username/IP are not needed to fix a bug.
  if (event.user !== undefined) {
    scrubbed.user = event.user.id === undefined ? {} : { id: event.user.id };
  }

  return scrubbed;
}

export interface TelemetryConfig {
  dsn: string;
  environment: string;
  release?: string;
  tracesSampleRate?: number;
}

export interface SentryOptionsLike {
  dsn: string;
  environment: string;
  release?: string;
  tracesSampleRate: number;
  sendDefaultPii: false;
  attachStacktrace: true;
  maxValueLength: number;
  normalizeDepth: number;
  beforeSend: (event: SentryEventLike) => SentryEventLike;
  beforeBreadcrumb: (breadcrumb: SentryBreadcrumbLike) => SentryBreadcrumbLike | null;
}

/**
 * Used by all three apps:
 *
 * ```ts
 * Sentry.init(createSentryOptions({ dsn: env.SENTRY_DSN, environment: env.NODE_ENV }));
 * ```
 *
 * No app may write its own `beforeSend` — change it here so all three change together.
 */
export function createSentryOptions(config: TelemetryConfig): SentryOptionsLike {
  return {
    dsn: config.dsn,
    environment: config.environment,
    ...(config.release === undefined ? {} : { release: config.release }),
    tracesSampleRate: config.tracesSampleRate ?? 0.1,
    // Off for good: default PII includes IP address and cookies.
    sendDefaultPii: false,
    attachStacktrace: true,
    maxValueLength: 512,
    normalizeDepth: 3,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  };
}
