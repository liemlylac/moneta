import { expect, it } from 'vitest';
import { serverName } from '../../../src/storage/index.js';
import type { Context } from './harness.js';

export function serverMetaSuite(ctx: Context): void {
  it('sets the server name once and returns the stored name to concurrent callers', async () => {
    const { serverMeta } = ctx().storage;
    expect(await serverMeta.getServerName()).toBeUndefined();
    const first = serverName('a.example.com');
    const second = serverName('b.example.com');
    const [a, b] = await Promise.all([
      serverMeta.putServerNameIfAbsent(first),
      serverMeta.putServerNameIfAbsent(second),
    ]);
    expect([first, second]).toContain(a);
    expect(b).toBe(a);
    expect(await serverMeta.getServerName()).toBe(a);
  });

  it('initializes metadata once per key, independent of the server name', async () => {
    const { serverMeta } = ctx().storage;
    const results = await Promise.all([
      serverMeta.getOrCreate('server_name', 'one'),
      serverMeta.getOrCreate('server_name', 'two'),
    ]);
    expect(new Set(results).size).toBe(1);
    expect(['one', 'two']).toContain(results[0]);
    expect(await serverMeta.getOrCreate('server_name', 'three')).toBe(results[0]);
    expect(await serverMeta.getOrCreate('other', '')).toBe('');
    expect(await serverMeta.getOrCreate('other', 'four')).toBe('');
    expect(await serverMeta.getServerName()).toBeUndefined();
  });
}
