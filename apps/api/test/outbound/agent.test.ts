import { expect, it, vi } from 'vitest';
import { createMetricsRegistry } from '../../src/metrics/counters.js';
import { createTransport } from '../../src/outbound/agent.js';
import { OutboundClient } from '../../src/outbound/index.js';
import { config, get, localAddress } from './fixtures/local.js';

it.each(['127.0.0.1', '2130706433', '[::1]', '[::ffff:7f00:1]', '[64:ff9b::7f00:1]'])(
  'rejects blocked literal %s without DNS',
  async (host) => {
    const resolver = vi.fn(async () => [localAddress]);
    const client = new OutboundClient(config({ allow: ['*'] }), createMetricsRegistry(), {
      resolver,
    });
    await expect(client.request(get(`https://${host}/notify`))).rejects.toMatchObject({
      reason: 'blocked_address',
    });
    expect(resolver).not.toHaveBeenCalled();
  },
);

it('rejects empty and mixed DNS answers and propagates resolver failure', async () => {
  const url = new URL('https://example.com');
  const blocked = (address: string) => address === localAddress.address;
  const resolve = (resolver: Parameters<typeof createTransport>[5]) =>
    createTransport(
      url,
      undefined,
      blocked,
      AbortSignal.timeout(1000),
      { timeout: 1000, maxResponseSize: 1 },
      resolver,
    );
  await expect(resolve(async () => [])).rejects.toThrow('no addresses');
  await expect(
    resolve(async () => [{ address: '8.8.8.8', family: 4 }, localAddress]),
  ).rejects.toMatchObject({
    reason: 'blocked_address',
  });
  const error = new Error('DNS unavailable');
  await expect(
    resolve(async () => {
      throw error;
    }),
  ).rejects.toBe(error);
});

it('bounds DNS by the request deadline', async () => {
  const client = new OutboundClient(
    config({ allow: ['*'], timeout: '20ms' }),
    createMetricsRegistry(),
    {
      resolver: () => new Promise(() => {}),
    },
  );
  await expect(client.request(get('https://example.com/notify'))).rejects.toMatchObject({
    name: 'TimeoutError',
  });
  expect(client.isBackingOff('example.com')).toBe(true);
});
