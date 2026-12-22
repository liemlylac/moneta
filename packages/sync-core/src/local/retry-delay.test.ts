import { describe, expect, it } from 'vitest';
import { nextRetryAt } from './retry-delay.js';

const MAX = Number.MAX_SAFE_INTEGER;

describe('nextRetryAt', () => {
  it('does not delay the initial attempt', () => {
    expect(nextRetryAt(1000, 0, 100, 5000)).toBe(1000);
  });

  it('doubles from the first failure up to the cap', () => {
    const delays = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => nextRetryAt(1000, n, 100, 5000) - 1000);
    expect(delays).toEqual([100, 200, 400, 800, 1600, 3200, 5000, 5000]);
  });

  it('never exceeds a cap below the base', () => {
    expect(nextRetryAt(0, 1, 100, 50)).toBe(50);
  });

  it('stays at the cap for huge failure counts', () => {
    expect(nextRetryAt(0, MAX, 1, 60_000)).toBe(60_000);
    expect(nextRetryAt(0, 10_000, 1000, MAX)).toBe(MAX);
  });

  it('accepts zero durations', () => {
    expect(nextRetryAt(7, MAX, 0, 5000)).toBe(7);
    expect(nextRetryAt(7, MAX, 100, 0)).toBe(7);
  });

  it('respects a longer server minimum, even beyond the cap', () => {
    expect(nextRetryAt(1000, 1, 100, 5000, 60_000)).toBe(61_000);
    expect(nextRetryAt(1000, 0, 100, 5000, 2000)).toBe(3000);
  });

  it('keeps the backoff when the server minimum is shorter', () => {
    expect(nextRetryAt(1000, 3, 100, 5000, 50)).toBe(1400);
  });

  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, MAX + 1])(
    'rejects %s in every argument',
    (bad) => {
      expect(() => nextRetryAt(bad, 1, 100, 5000)).toThrow(RangeError);
      expect(() => nextRetryAt(0, bad, 100, 5000)).toThrow(RangeError);
      expect(() => nextRetryAt(0, 1, bad, 5000)).toThrow(RangeError);
      expect(() => nextRetryAt(0, 1, 100, bad)).toThrow(RangeError);
      expect(() => nextRetryAt(0, 1, 100, 5000, bad)).toThrow(RangeError);
    },
  );

  it('rejects a retry time past the safe integer range', () => {
    expect(nextRetryAt(MAX - 100, 1, 100, 5000)).toBe(MAX);
    expect(() => nextRetryAt(MAX - 99, 1, 100, 5000)).toThrow(RangeError);
    expect(() => nextRetryAt(1, 0, 100, 5000, MAX)).toThrow(RangeError);
  });
});
