import { describe, expect, it } from 'vitest';
import {
  CURRENCIES,
  decimalsOf,
  formatAmount,
  parseAmount,
  toCurrency,
  type Currency,
} from '../src/currency.js';
import { DemoError } from '../src/errors.js';

describe('currencies', () => {
  it('takes the decimals from Intl', () => {
    expect(CURRENCIES.map((c) => [c, decimalsOf(c)])).toEqual([
      ['VND', 0],
      ['USD', 2],
      ['EUR', 2],
      ['JPY', 0],
    ]);
  });

  it('toCurrency accepts only the supported codes', () => {
    expect(toCurrency('EUR')).toBe('EUR');
    for (const bad of ['GBP', 'usd', '']) expect(() => toCurrency(bad)).toThrow(DemoError);
  });
});

describe('parseAmount', () => {
  it.each<[string, Currency, number]>([
    ['12.34', 'USD', 1234],
    ['45000', 'VND', 45_000],
    ['0.29', 'USD', 29],
    ['1.5', 'EUR', 150],
    ['-0.01', 'USD', -1],
    [' -25000 ', 'JPY', -25_000],
    ['90071992547409.91', 'USD', Number.MAX_SAFE_INTEGER],
  ])('%s %s is %i minor units', (input, currency, expected) => {
    expect(parseAmount(input, currency)).toBe(expected);
  });

  it.each<[string, Currency]>([
    ['1.5', 'VND'],
    ['1.0', 'JPY'],
    ['1.234', 'USD'],
    ['1e3', 'USD'],
    ['1,000', 'USD'],
    ['1 000', 'VND'],
    ['1.', 'USD'],
    ['.5', 'USD'],
    ['+1', 'VND'],
    ['abc', 'VND'],
    ['', 'VND'],
    ['0', 'VND'],
    ['-0.00', 'USD'],
    ['9007199254740992', 'VND'],
    ['9007199254740993', 'VND'],
    ['90071992547409.92', 'USD'],
  ])('refuses "%s" %s', (input, currency) => {
    expect(() => parseAmount(input, currency)).toThrow(DemoError);
  });
});

describe('formatAmount', () => {
  it.each<[number | bigint, Currency, string]>([
    [1234, 'USD', '$12.34'],
    [5, 'USD', '$0.05'],
    [-5, 'EUR', '-€0.05'],
    [0, 'USD', '$0.00'],
    [45_000, 'VND', '₫45,000'],
    [-1000, 'JPY', '-¥1,000'],
    [Number.MAX_SAFE_INTEGER, 'USD', '$90,071,992,547,409.91'],
    [123_456_789_012_345_678_901n, 'USD', '$1,234,567,890,123,456,789.01'],
  ])('%s %s is %s', (minorUnits, currency, expected) => {
    expect(formatAmount(minorUnits, currency)).toBe(expected);
  });

  it('refuses a fraction or an unsafe number', () => {
    for (const bad of [1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, Infinity])
      expect(() => formatAmount(bad, 'USD')).toThrow(DemoError);
  });
});
