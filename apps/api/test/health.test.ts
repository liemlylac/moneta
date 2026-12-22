import { expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { HEALTH_PATH, HealthController } from '../src/health/health.controller.js';

it('serves the generic health check without enabling CORS', async ({ onTestFinished }) => {
  expect(HEALTH_PATH).toBe('/_moneta/health');
  expect(new HealthController().check()).toEqual({ status: 'ok' });
  const app = await createApp();
  onTestFinished(() => app.close());
  const response = await app.inject({
    method: 'GET',
    url: HEALTH_PATH,
    headers: { origin: 'https://example.org' },
  });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ status: 'ok' });
  expect(response.headers['access-control-allow-origin']).toBeUndefined();
});

it.each([
  { method: 'GET', url: '/unknown?private=value' },
  { method: 'POST', url: HEALTH_PATH },
] as const)('returns a JSON 404 for $method $url', async (request) => {
  const app = await createApp();
  try {
    const response = await app.inject(request);
    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.json()).toEqual({
      error: { code: 'not_found', message: 'Resource not found', retryable: false },
    });
  } finally {
    await app.close();
  }
});
