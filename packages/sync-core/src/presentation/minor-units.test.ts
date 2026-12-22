import { describe, expect, it } from 'vitest';
import { formatMinorUnits } from './minor-units.js';

describe('formatMinorUnits', () => {
  it.each([
    [0, 'VND', '0 VND (minor units)'],
    [-0, 'VND', '0 VND (minor units)'],
    [-150, 'USD', '-150 USD (minor units)'],
    [Number.MAX_SAFE_INTEGER, 'VND', '9007199254740991 VND (minor units)'],
    [9007199254740993n, 'USD', '9007199254740993 USD (minor units)'],
    [-123456789012345678901234567890n, 'VND', '-123456789012345678901234567890 VND (minor units)'],
  ])('prints %s %s exactly', (amount, currency, text) => {
    expect(formatMinorUnits(amount, currency)).toBe(text);
  });

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'rejects the number %s',
    (amount) => {
      expect(() => formatMinorUnits(amount, 'VND')).toThrow('amount');
    },
  );

  it('rejects an amount that is not a number', () => {
    // @ts-expect-error a string amount must not compile
    expect(() => formatMinorUnits('100', 'VND')).toThrow('amount');
  });

  it.each(['', 'vnd', 'US', 'USDT', 'USD\n', '\u202EUSD', 'U\u0000D'])(
    'rejects the currency %j',
    (currency) => {
      expect(() => formatMinorUnits(1, currency)).toThrow('currency');
    },
  );
});
