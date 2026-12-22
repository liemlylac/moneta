const STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx'] as const;
const PURPOSES = ['pusher', 'federation', 'sso', 'captcha', 'error_reporting'] as const;
const REFUSALS = [
  ...(['purpose_disabled', 'scheme', 'host_not_allowed', 'port'] as const),
  ...(['credentials_in_url', 'fragment', 'path_not_allowed', 'blocked_address'] as const),
];

const COUNTERS = {
  outbound_requests_total: {
    purpose: PURPOSES,
    entry: 'configured',
    status: [...STATUS_CLASSES, 'error'],
  },
  outbound_refused_total: { purpose: PURPOSES, reason: REFUSALS },
  http_requests_total: { status: ['1xx', ...STATUS_CLASSES] },
  storage_errors_total: { kind: ['already_exists', 'conflict', 'not_found', 'unavailable'] },
  error_reports_dropped_total: {},
} as const;

export type CounterName = keyof typeof COUNTERS;
export type CounterLabels<N extends CounterName> = {
  [L in keyof (typeof COUNTERS)[N]]: (typeof COUNTERS)[N][L] extends readonly (infer V)[]
    ? V
    : string;
};
export interface CounterSample {
  name: CounterName;
  labels: Record<string, string>;
  value: number;
}
export interface MetricsRegistry {
  increment<N extends CounterName>(
    name: N,
    ...labels: keyof CounterLabels<N> extends never ? [] : [CounterLabels<N>]
  ): void;
  snapshot(): CounterSample[];
}

function accepts(allowed: readonly string[] | 'configured', value: unknown): value is string {
  if (typeof value !== 'string') return false;
  // An allow-list entry has no closed list here; refuse anything shaped like a URL.
  return allowed === 'configured' ? /^[^/?#@\s]+$/.test(value) : allowed.includes(value);
}

export function createMetricsRegistry(): MetricsRegistry {
  const samples = new Map<string, CounterSample>();
  return {
    increment(name, ...[labels]) {
      if (!Object.hasOwn(COUNTERS, name)) return;
      const rules: Record<string, readonly string[] | 'configured'> = COUNTERS[name];
      const given: Record<string, unknown> = { ...labels };
      if (Object.keys(given).length !== Object.keys(rules).length) return;
      const accepted: Record<string, string> = {};
      for (const [label, allowed] of Object.entries(rules)) {
        const value = given[label];
        if (!accepts(allowed, value)) return;
        accepted[label] = value;
      }
      const key = JSON.stringify([name, accepted]);
      const value = (samples.get(key)?.value ?? 0) + 1;
      samples.set(key, { name, labels: accepted, value });
    },
    snapshot: () => structuredClone([...samples.values()]),
  };
}
