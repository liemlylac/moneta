import { captureException, getClient } from '@sentry/core';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { boot } from '../src/boot.js';
import { OutboundClient } from '../src/outbound/client.js';
import { fixture, prepare } from './config/fixtures/files.js';

vi.mock('../src/app.js', async (load) => {
  const actual = await load<typeof import('../src/app.js')>();
  return {
    ...actual,
    createApp: async (...args: Parameters<typeof actual.createApp>) => {
      const app = await actual.createApp(...args);
      const fastify = app.getHttpAdapter().getInstance();
      vi.spyOn(fastify, 'listen').mockResolvedValue(undefined);
      vi.spyOn(fastify.server, 'address').mockReturnValue({
        address: '127.0.0.1',
        port: 8000,
        family: 'IPv4',
      });
      return app;
    },
  };
});

afterEach(() => {
  getClient()?.dispose();
  vi.restoreAllMocks();
});

it('initialises reporting with the boot-created outbound client', async () => {
  const { dir, paths } = await prepare([fixture('minimal.yaml')], onTestFinished);
  const file = join(dir, 'instance.yaml');
  await writeFile(
    file,
    JSON.stringify({
      server: { signing_key_path: join(dir, 'signing.key') },
      storage: { driver: 'memory' },
      instance: { listen: { port: 8000, bind: ['127.0.0.1'] } },
      observability: { error_reporting: { dsn: 'https://public@report.example/42' } },
    }),
  );
  const request = vi.spyOn(OutboundClient.prototype, 'request').mockResolvedValue({
    status: 200,
    headers: {},
    body: Buffer.alloc(0),
    redirected: false,
  });
  const server = await boot([...paths, file].flatMap((path) => ['--config', path]));
  onTestFinished(() => server.close());
  captureException(new Error('private'));
  await getClient()?.flush(1000);
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      purpose: 'error_reporting',
      expectedPath: '/api/42/envelope/',
    }),
  );
});
