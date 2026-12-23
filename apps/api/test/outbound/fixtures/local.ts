import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { Server, Socket } from 'node:net';
import type { TestContext } from 'vitest';
import { monetaConfigSchema } from '../../../src/config/schema.js';

const fixture = (name: string) => readFileSync(new URL(name, import.meta.url));
export const ca = fixture('localhost-cert.pem');
export const localAddress = { address: '127.0.0.1', family: 4 };
export const localNetworks = ['127.0.0.0/8'];

export function config(pusher: object, proxy: object | null = null) {
  return monetaConfigSchema.parse({
    server: { server_name: 'moneta.example' },
    storage: { driver: 'memory' },
    outbound: { pusher, proxy },
  });
}

export async function listen(server: Server, onTestFinished: TestContext['onTestFinished']) {
  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.listen(0, localAddress.address);
  await once(server, 'listening');
  onTestFinished(async () => {
    for (const socket of sockets) socket.destroy();
    server.close();
    await once(server, 'close');
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP listener');
  return address.port;
}

export async function httpsServer(onTestFinished: TestContext['onTestFinished']) {
  const targets: (string | undefined)[] = [];
  const names: string[] = [];
  const hosts: (string | undefined)[] = [];
  const server = createServer({ cert: ca, key: fixture('localhost-key.pem') }, (req, res) => {
    targets.push(req.url);
    hosts.push(req.headers.host);
    if (req.url === '/slow') return;
    const redirect = Number(req.url?.slice(1));
    if ([301, 302, 307].includes(redirect)) res.writeHead(redirect, { location: '/followed' });
    res.end('hello');
  });
  server.on('secureConnection', (socket) => names.push(String(Reflect.get(socket, 'servername'))));
  let connections = 0;
  server.on('connection', () => connections++);
  const port = await listen(server, onTestFinished);
  return { port, targets, names, hosts, connections: () => connections };
}

export const get = (url: string, expectedPath = '/notify') => ({
  purpose: 'pusher' as const,
  method: 'GET',
  url,
  expectedPath,
});
