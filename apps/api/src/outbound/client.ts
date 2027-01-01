import { request, type Dispatcher } from 'undici';
import { z } from 'zod';
import type { MonetaConfig } from '../config/schema.js';
import type { CounterLabels, MetricsRegistry } from '../metrics/counters.js';
import { createTransport, OutboundRefusedError, type Resolver } from './agent.js';
import { OutboundPolicy } from './allowlist.js';
import { HostBackoff } from './backoff.js';
import { errorReportingEndpoint, withDerivedHosts } from './purposes.js';

const requestOptions = z.object({
  method: z
    .string()
    .regex(/^[!#$%&'*+.^_`|~\dA-Za-z-]+$/)
    .refine((method) => !/^connect$/i.test(method)),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.union([z.string(), z.instanceof(Uint8Array)]).optional(),
  max_response_bytes: z
    .int()
    .nonnegative()
    .default(1024 ** 2),
});

type Request = z.input<typeof requestOptions> & {
  purpose: 'pusher' | 'federation' | 'sso' | 'captcha' | 'error_reporting';
  url: string;
  expectedPath: string;
};
type Status = CounterLabels<'outbound_requests_total'>['status'];

export class OutboundClient {
  private readonly config;
  private readonly policy;
  private readonly backoff;
  private readonly errorEndpoint;

  constructor(
    config: Pick<MonetaConfig, 'outbound' | 'sso' | 'registration' | 'push'> &
      Partial<Pick<MonetaConfig, 'observability'>>,
    private readonly metrics: MetricsRegistry,
    private readonly options: { resolver?: Resolver; ca?: string | Buffer } = {},
  ) {
    this.config = withDerivedHosts(config);
    this.errorEndpoint = errorReportingEndpoint(config.observability?.error_reporting.dsn ?? null);
    this.policy = new OutboundPolicy(this.config);
    this.backoff = new HostBackoff(config.push.retry.backoff, config.push.retry.max_attempts);
  }

  isBackingOff(host: string): boolean {
    return this.backoff.isBackingOff(host.toLowerCase().replace(/^\[(.*)\]$/, '$1'));
  }

  async request(input: Request) {
    const { purpose, url: rawUrl, expectedPath } = input;
    const match = this.policy.check(purpose, rawUrl);
    let status: Status = 'error';
    let dispatcher: Dispatcher | undefined;
    let signal: AbortSignal | undefined;
    try {
      if (!match.ok) throw new OutboundRefusedError(match.reason);
      const url = new URL(rawUrl);
      const path = purpose === 'error_reporting' ? this.errorEndpoint?.pathname : expectedPath;
      if (url.pathname !== path) throw new OutboundRefusedError('path_not_allowed');
      const { method, headers, body, max_response_bytes } = requestOptions.parse(input);
      const timeout = Math.min(this.config[purpose].timeout, 2 ** 31 - 1);
      signal = AbortSignal.timeout(timeout);
      const proxy = this.config.proxy;
      const proxyUrl =
        proxy && !proxy.no_proxy.some((host) => host.toLowerCase() === match.host)
          ? new URL(proxy.https)
          : undefined;
      const target = await createTransport(
        url,
        proxyUrl,
        (address) => this.policy.isBlockedAddress(purpose, address),
        signal,
        { timeout, maxResponseSize: max_response_bytes, ca: this.options.ca },
        this.options.resolver,
      );
      dispatcher = target.dispatcher;
      signal.throwIfAborted();
      const forwarded = Object.entries(headers ?? {}).filter(
        ([name]) => name.toLowerCase() !== 'host',
      );
      const result = await request(target.url, {
        dispatcher,
        method,
        headers: [...forwarded.flat(), 'host', url.host],
        body: body ?? null,
        signal,
        idempotent: false,
      });

      const responseBody = Buffer.from(await result.body.arrayBuffer());
      const code = result.statusCode;
      if (code >= 200 && code < 600) status = `${String(Math.floor(code / 100))}xx` as Status;
      if (status === '2xx') this.backoff.succeed(match.host);
      else this.backoff.fail(match.host);
      return {
        status: code,
        headers: result.headers,
        body: responseBody,
        redirected: status === '3xx',
      };
    } catch (error) {
      if (error instanceof OutboundRefusedError) {
        this.metrics.increment('outbound_refused_total', {
          purpose,
          reason: error.reason,
        });
      } else if (match.ok && !(error instanceof z.ZodError)) {
        this.backoff.fail(match.host);
        signal?.throwIfAborted();
      }
      throw error;
    } finally {
      if (match.ok) {
        this.metrics.increment('outbound_requests_total', {
          purpose,
          entry: match.entry,
          status,
        });
      }
      await dispatcher?.destroy();
    }
  }
}
