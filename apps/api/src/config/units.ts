import { isIP } from 'node:net';
import { z } from 'zod';

const DURATION_MS = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
} as const;
const SIZE_BYTES = { K: 1024, M: 1024 ** 2, G: 1024 ** 3 } as const;

function scaled(text: string, pattern: RegExp, units: Record<string, number>): number | null {
  const match = pattern.exec(text);
  if (!match) return null;
  const value = Number(match[1]) * (units[match[2] ?? ''] ?? Number.NaN);
  return Number.isSafeInteger(value) ? value : null;
}

export interface DurationOptions {
  infinity?: boolean;
}

/** Milliseconds, or `Infinity`. */
export function parseDuration(text: string, { infinity = false }: DurationOptions = {}): number {
  if (infinity && text === 'infinity') return Infinity;
  const ms = scaled(text, /^(\d+)(ms|s|m|h|d|w)$/, DURATION_MS);
  if (ms === null) {
    const extra = infinity ? ' or "infinity"' : '';
    throw new RangeError(`expected a duration such as 500ms, 30s, 5m, 1h, 7d, 4w${extra}`);
  }
  return ms;
}

/** Bytes; K, M and G are powers of 1024. */
export function parseSize(text: string): number {
  const bytes = scaled(text, /^(\d+)([KMG])$/, SIZE_BYTES);
  if (bytes === null) throw new RangeError('expected a size such as 512K, 50M, 1G');
  return bytes;
}

function parsed(parse: (text: string) => number) {
  return z.string().transform((text, ctx) => {
    try {
      return parse(text);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      ctx.addIssue({ code: 'custom', message: error.message });
      return z.NEVER;
    }
  });
}

export const duration = (options?: DurationOptions) => parsed((t) => parseDuration(t, options));

export const size = () => parsed(parseSize);

export const ipAddress = () =>
  z.string().refine((text) => isIP(text) !== 0, 'expected an IP address');

function isCidr(text: string): boolean {
  const [address = '', prefix = '', ...rest] = text.split('/');
  const family = isIP(address);
  if (rest.length > 0 || family === 0 || address.includes('%') || !/^\d{1,3}$/.test(prefix)) {
    return false;
  }
  return Number(prefix) <= (family === 4 ? 32 : 128);
}

export const cidr = () => z.string().refine(isCidr, 'expected a CIDR such as 10.0.0.0/8');
