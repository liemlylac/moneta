import { createServer } from 'node:http';
import { connect } from 'node:net';
import { expect, it, vi } from 'vitest';
import { createMetricsRegistry } from '../../src/metrics/counters.js';
import { OutboundClient } from '../../src/outbound/index.js';
import {
  ca,
  config,
  get,
  httpsServer,
  listen,
  localAddress,
  localNetworks,
} from './fixtures/local.js';

it('pins CONNECT to a checked address, keeps TLS on the original name and checks DNS again on a new call', async ({
  onTestFinished,
}) => {
  const target = await httpsServer(onTestFinished);
  const targetPort = String(target.port);
  const tunnels: (string | undefined)[] = [];
  let connections = 0;
  const proxy = createServer().on('connection', () => connections++);
  proxy.on('connect', (req, socket, head) => {
    tunnels.push(req.url);
    const upstream = connect(target.port, localAddress.address, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    socket.once('close', () => upstream.destroy());
    upstream.once('error', () => socket.destroy());
    upstream.once('close', () => socket.destroy());
  });
  const port = await listen(proxy, onTestFinished);
  const resolver = vi
    .fn()
    .mockResolvedValueOnce([{ address: '2606:4700::1111', family: 6 }])
    .mockResolvedValueOnce([{ address: '10.1.2.3', family: 4 }])
    .mockResolvedValueOnce([{ address: '8.8.8.8', family: 4 }]);
  const client = new OutboundClient(
    config(
      {
        allow: [`localhost:${targetPort}`, `wrong.example:${targetPort}`],
        allow_private_networks: localNetworks,
      },
      { https: `http://127.0.0.1:${String(port)}` },
    ),
    createMetricsRegistry(),
    { ca, resolver },
  );
  const input = get(`https://localhost:${targetPort}/notify`);
  await expect(
    client.request({ ...input, url: input.url.replace('localhost', 'unlisted.example') }),
  ).rejects.toMatchObject({ reason: 'host_not_allowed' });
  expect(connections).toBe(0);
  expect(resolver).not.toHaveBeenCalled();
  await expect(
    client.request({ ...input, headers: { Host: 'wrong.example' } }),
  ).resolves.toMatchObject({ status: 200 });
  expect(tunnels).toEqual([`[2606:4700::1111]:${targetPort}`]);
  expect(target.names).toEqual(['localhost']);
  expect(target.hosts).toEqual([`localhost:${targetPort}`]);
  await expect(client.request(input)).rejects.toMatchObject({ reason: 'blocked_address' });
  expect(connections).toBe(1);
  await expect(
    client.request({ ...input, url: input.url.replace('localhost', 'wrong.example') }),
  ).rejects.toMatchObject({
    code: 'ERR_TLS_CERT_ALTNAME_INVALID',
  });
  expect(tunnels.at(-1)).toBe(`8.8.8.8:${targetPort}`);
  expect(resolver).toHaveBeenCalledTimes(3);
});

it('rejects private destinations on both routes and rejects a blocked proxy itself', async ({
  onTestFinished,
}) => {
  let connections = 0;
  const port = await listen(
    createServer().on('connection', () => connections++),
    onTestFinished,
  );
  const publicAddress = { address: '8.8.8.8', family: 4 };
  for (const [addresses, no_proxy] of [
    [[localAddress], []],
    [[publicAddress, localAddress], []],
    [[localAddress], ['example.com']],
    [[publicAddress, localAddress], ['example.com']],
    [[publicAddress], []],
  ] as const) {
    const client = new OutboundClient(
      config({ allow: ['example.com'] }, { https: `http://127.0.0.1:${String(port)}`, no_proxy }),
      createMetricsRegistry(),
      { resolver: async () => addresses },
    );
    await expect(client.request(get('https://example.com/notify'))).rejects.toMatchObject({
      reason: 'blocked_address',
    });
  }
  expect(connections).toBe(0);
});
