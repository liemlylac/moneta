import { DemoError } from './errors.js';

export const CURRENCIES = ['VND', 'USD', 'EUR', 'JPY'] as const;
export type Currency = (typeof CURRENCIES)[number];

// Its decimal point is the one parseAmount reads.
const LOCALE = 'en-US';

const formatter = (currency: Currency) =>
  new Intl.NumberFormat(LOCALE, { style: 'currency', currency });

export function toCurrency(value: string): Currency {
  const currency = CURRENCIES.find((c) => c === value);
  if (currency === undefined) throw new DemoError(`unsupported currency: ${value}`);
  return currency;
}

export function decimalsOf(currency: Currency): number {
  const decimals = formatter(currency).resolvedOptions().maximumFractionDigits;
  if (decimals === undefined) throw new Error(`Intl gives no decimals for ${currency}`);
  return decimals;
}

export function parseAmount(input: string, currency: Currency): number {
  const match = /^(-?\d+)(?:\.(\d+))?$/.exec(input.trim());
  if (match === null) throw new DemoError('amount must be digits, with "." before any decimals');
  const [, whole = '', fraction = ''] = match;
  const decimals = decimalsOf(currency);
  if (fraction.length > decimals)
    throw new DemoError(`${currency} amounts take at most ${String(decimals)} decimals`);
  const amount = Number(whole + fraction.padEnd(decimals, '0'));
  if (!Number.isSafeInteger(amount) || amount === 0)
    throw new DemoError('amount must be a non-zero safe integer');
  return amount;
}

export function toDecimalString(minorUnits: number | bigint, currency: Currency): string {
  if (typeof minorUnits === 'number' && !Number.isSafeInteger(minorUnits))
    throw new DemoError('amount must be a safe integer');
  const value = BigInt(minorUnits);
  const decimals = decimalsOf(currency);
  const digits = String(value < 0n ? -value : value).padStart(decimals + 1, '0');
  const point = digits.length - decimals;
  const whole = `${value < 0n ? '-' : ''}${digits.slice(0, point)}`;
  return decimals === 0 ? whole : `${whole}.${digits.slice(point)}`;
}

export function formatAmount(minorUnits: number | bigint, currency: Currency): string {
  const decimal = toDecimalString(minorUnits, currency);
  // A decimal string is formatted exactly; a number would round large values.
  return formatter(currency).format(decimal as `${number}`);
}
