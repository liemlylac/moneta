import { expect, it } from 'vitest';
import { HostBackoff } from '../../src/outbound/backoff.js';

it('doubles up to the cap, isolates hosts and clears failures after success', () => {
  let now = 0;
  const backoff = new HostBackoff(10, 3, () => now);
  for (const wait of [10, 20, 40, 40]) {
    expect(backoff.isBackingOff('a')).toBe(false);
    backoff.fail('a');
    now += wait - 1;
    expect(backoff.isBackingOff('a')).toBe(true);
    expect(backoff.isBackingOff('b')).toBe(false);
    now++;
  }
  backoff.fail('a');
  backoff.succeed('a');
  expect(backoff.isBackingOff('a')).toBe(false);
  backoff.fail('a');
  now += 10;
  expect(backoff.isBackingOff('a')).toBe(false);
});
