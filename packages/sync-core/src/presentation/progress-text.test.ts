import { describe, expect, it } from 'vitest';
import { progressText } from './progress-text.js';

describe('progressText', () => {
  it.each([
    [0, 0, 0, 'Downloading 0/0', 'Verifying 0/0'],
    [500, 497, 1000, 'Downloading 500/1000', 'Verifying 497/1000'],
    [1000, 1000, 1000, 'Downloading 1000/1000', 'Verifying 1000/1000'],
    [0, 0, undefined, 'Downloading 0', 'Verifying 0'],
    [500, 497, undefined, 'Downloading 500', 'Verifying 497'],
  ])('formats %s downloaded, %s checked of %s', (downloaded, checked, total, first, second) => {
    expect(progressText(downloaded, checked, total)).toEqual({
      downloading: first,
      verifying: second,
    });
  });

  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'rejects the count %s',
    (bad) => {
      expect(() => progressText(bad, 0)).toThrow(RangeError);
      expect(() => progressText(0, bad)).toThrow(RangeError);
      expect(() => progressText(0, 0, bad)).toThrow(RangeError);
    },
  );

  it('rejects over-counted input', () => {
    expect(() => progressText(11, 0, 10)).toThrow(RangeError);
    expect(() => progressText(5, 6)).toThrow(RangeError);
  });
});
