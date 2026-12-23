import { describe, expect, it } from 'vitest';
import { parseAmount, toDecimalString, type Currency } from '../src/currency.js';
import { DemoError } from '../src/errors.js';

describe('toDecimalString', () => {
  it.each<[number, Currency, string]>([
    [-45_000, 'VND', '-45000'],
    [1000, 'JPY', '1000'],
    [1234, 'USD', '12.34'],
    [-5, 'EUR', '-0.05'],
    [Number.MAX_SAFE_INTEGER, 'USD', '90071992547409.91'],
  ])('%i %s is "%s", which parseAmount reads back', (minorUnits, currency, expected) => {
    const text = toDecimalString(minorUnits, currency);
    expect(text).toBe(expected);
    expect(parseAmount(text, currency)).toBe(minorUnits);
  });

  it('refuses a fraction or an unsafe number', () => {
    for (const bad of [1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN])
      expect(() => toDecimalString(bad, 'USD')).toThrow(DemoError);
  });
});
