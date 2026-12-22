import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import config from '../vitest.config.js';

const manifest: unknown = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

describe('@moneta/web workspace', () => {
  it('is a private ESM package linked to the shared packages', () => {
    expect(manifest).toMatchObject({
      name: '@moneta/web',
      private: true,
      type: 'module',
      dependencies: {
        '@moneta/crypto': 'workspace:*',
        '@moneta/schema': 'workspace:*',
        '@moneta/sync-core': 'workspace:*',
      },
    });
  });

  it('resolves the shared entry points', async () => {
    const crypto = await import('@moneta/crypto');
    const schema = await import('@moneta/schema');
    const syncCore = await import('@moneta/sync-core');

    expect(crypto.generateSpaceKey).toBeTypeOf('function');
    expect(schema.Envelope.safeParse({}).success).toBe(false);
    expect(syncCore.pullLoop).toBeTypeOf('function');
  });

  it('discovers only unit and e2e suites', () => {
    expect(config.test?.include).toEqual(['test/*.test.ts', 'test/e2e/**/*.test.ts']);
    expect(config.test?.exclude).toContain('test/compose/**');
  });
});
