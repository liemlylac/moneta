import { resetLogSink, setLogSink } from '@moneta/observability';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app.js';
import { ConfigModule } from '../../src/config/config.module.js';
import { createMetricsRegistry } from '../../src/metrics/counters.js';
import { MetricsModule } from '../../src/metrics/metrics.module.js';
import {
  OUTBOUND_CLIENT,
  OutboundClient,
  OutboundModule,
  OutboundRefusedError,
} from '../../src/outbound/index.js';
import { ca, config, get, httpsServer, localAddress, localNetworks } from './fixtures/local.js';

it('refuses host and path before DNS or sockets, and validates a hostname once per connection', async ({
  onTestFinished,
}) => {
  const server = await httpsServer(onTestFinished);
  const url = `https://localhost:${String(server.port)}`;
  const resolver = vi.fn(async () => [localAddress]);
  const options = { ca, resolver };
  const policy = { allow: [`localhost:${String(server.port)}`] };
  const metrics = createMetricsRegistry();
  const denied = new OutboundClient(config(policy), metrics, options);
  await expect(denied.request(get(url + '/notify', '/another'))).rejects.toMatchObject({
    reason: 'path_not_allowed',
  });
  await expect(
    denied.request(get(url.replace('localhost', 'other') + '/notify')),
  ).rejects.toMatchObject({
    reason: 'host_not_allowed',
  });
  expect(resolver).not.toHaveBeenCalled();
  expect(server.connections()).toBe(0);
  await expect(denied.request(get(url + '/notify'))).rejects.toEqual(
    new OutboundRefusedError('blocked_address'),
  );
  expect(server.connections()).toBe(0);

  const allowed = new OutboundClient(
    config({ ...policy, allow_private_networks: localNetworks }),
    metrics,
    options,
  );
  await expect(allowed.request(get(url + '/notify'))).resolves.toMatchObject({
    status: 200,
    body: Buffer.from('hello'),
    redirected: false,
  });
  expect(resolver).toHaveBeenCalledTimes(2);
  expect(server.targets).toEqual(['/notify']);
});

it('returns redirects, enforces the byte cap and times out only the affected host', async ({
  onTestFinished,
}) => {
  const { port, targets } = await httpsServer(onTestFinished);
  const client = new OutboundClient(
    config({
      allow: [`localhost:${String(port)}`],
      allow_private_networks: localNetworks,
      timeout: '300ms',
    }),
    createMetricsRegistry(),
    { ca, resolver: async () => [localAddress] },
  );
  const url = `https://localhost:${String(port)}`;
  for (const code of [301, 302, 307]) {
    const path = `/${String(code)}`;
    await expect(client.request(get(url + path, path))).resolves.toMatchObject({
      status: code,
      redirected: true,
      headers: { location: '/followed' },
    });
  }
  expect(targets).toEqual(['/301', '/302', '/307']);
  await expect(
    client.request({ ...get(url + '/notify'), max_response_bytes: 4 }),
  ).rejects.toMatchObject({
    code: 'UND_ERR_RES_EXCEEDED_MAX_SIZE',
  });
  await expect(
    client.request({ ...get(url + '/notify'), max_response_bytes: 5 }),
  ).resolves.toMatchObject({ status: 200 });
  expect(client.isBackingOff('localhost')).toBe(false);
  await expect(client.request(get(url + '/slow', '/slow'))).rejects.toMatchObject({
    name: 'TimeoutError',
  });
  expect(targets.at(-1)).toBe('/slow');
  expect(client.isBackingOff('LOCALHOST')).toBe(true);
  expect(client.isBackingOff('other')).toBe(false);
});

it('uses the default 1 MiB cap, backs off on non-2xx, and destroys each dispatcher', async ({
  onTestFinished,
}) => {
  const server = await httpsServer(onTestFinished);
  const client = new OutboundClient(
    config({ allow: [`localhost:${String(server.port)}`], allow_private_networks: localNetworks }),
    createMetricsRegistry(),
    { ca, resolver: async () => [localAddress] },
  );
  const url = `https://localhost:${String(server.port)}`;
  await expect(client.request(get(`${url}/fail`, '/fail'))).resolves.toMatchObject({ status: 503 });
  expect(client.isBackingOff('localhost')).toBe(true);
  await expect(client.request(get(`${url}/large`, '/large'))).rejects.toMatchObject({
    code: 'UND_ERR_RES_EXCEEDED_MAX_SIZE',
  });
  await vi.waitFor(() => {
    expect(server.closedConnections()).toBe(server.connections());
  });
});

it('validates a CONNECT method before resolving and does not back off on invalid input', async ({
  onTestFinished,
}) => {
  const server = await httpsServer(onTestFinished);
  const resolver = vi.fn(async () => [localAddress]);
  const client = new OutboundClient(
    config({ allow: [`localhost:${String(server.port)}`], allow_private_networks: localNetworks }),
    createMetricsRegistry(),
    { ca, resolver },
  );
  const url = `https://localhost:${String(server.port)}/notify`;
  await expect(client.request({ ...get(url), method: 'CONNECT' })).rejects.toBeInstanceOf(
    z.ZodError,
  );
  expect(resolver).not.toHaveBeenCalled();
  expect(client.isBackingOff('localhost')).toBe(false);
});

it('counts outcomes with the matched entry and sends nothing to the log sink', async ({
  onTestFinished,
}) => {
  const sink = vi.fn();
  setLogSink(sink);
  onTestFinished(resetLogSink);
  const { port } = await httpsServer(onTestFinished);
  const entry = `*.example.com:${String(port)}`;
  const localhost = `localhost:${String(port)}`;
  const metrics = createMetricsRegistry();
  const client = new OutboundClient(
    config({ allow: [entry, localhost], allow_private_networks: localNetworks }),
    metrics,
    {
      ca,
      resolver: async () => [localAddress],
    },
  );
  const input = get(`https://hidden.example.com:${String(port)}/notify?private=value`);
  await expect(client.request(input)).rejects.toMatchObject({
    code: 'ERR_TLS_CERT_ALTNAME_INVALID',
  });
  await expect(client.request({ ...input, expectedPath: '/different' })).rejects.toBeInstanceOf(
    OutboundRefusedError,
  );
  await client.request(get(`https://${localhost}/notify`));
  expect(sink).not.toHaveBeenCalled();
  expect(metrics.snapshot().map(({ name, labels, value }) => [name, labels, value])).toEqual([
    ['outbound_requests_total', { purpose: 'pusher', entry, status: 'error' }, 2],
    ['outbound_refused_total', { purpose: 'pusher', reason: 'path_not_allowed' }, 1],
    ['outbound_requests_total', { purpose: 'pusher', entry: localhost, status: '2xx' }, 1],
  ]);
});

it('injects the configured client and uses derived provider hosts', async ({ onTestFinished }) => {
  const metrics = createMetricsRegistry();
  const given = config({});
  const modules = [ConfigModule.forRoot(given), MetricsModule.forRoot(metrics), OutboundModule];
  const app = await createApp({ modules });
  onTestFinished(() => app.close());
  const client = app.get<OutboundClient>(OUTBOUND_CLIENT);
  await expect(
    client.request({ ...get('https://www.googleapis.com/wrong', '/keys'), purpose: 'sso' }),
  ).rejects.toMatchObject({ reason: 'path_not_allowed' });
});
