import { describe, expect, it } from 'vitest';
import { cidr, duration, parseDuration, parseSize, size } from '../../src/config/units.js';

describe('parseDuration', () => {
  it.each([
    ['500ms', 500],
    ['30s', 30_000],
    ['5m', 300_000],
    ['1h', 3_600_000],
    ['7d', 604_800_000],
    ['4w', 2_419_200_000],
    ['0s', 0],
  ])('reads %s', (text, ms) => {
    expect(parseDuration(text)).toBe(ms);
  });

  it.each(['1.5s', '-1s', '10', '10y', '10S', ' 10s', '10s ', 's', '', '1h30m', '99999999999999w'])(
    'rejects %j',
    (text) => {
      expect(() => parseDuration(text)).toThrow(RangeError);
    },
  );

  it('accepts infinity only when allowed', () => {
    expect(parseDuration('infinity', { infinity: true })).toBe(Infinity);
    expect(() => parseDuration('infinity')).toThrow(RangeError);
    expect(() => parseDuration('infinity', { infinity: false })).toThrow(RangeError);
  });
});

describe('parseSize', () => {
  it.each([
    ['512K', 524_288],
    ['50M', 52_428_800],
    ['1G', 1_073_741_824],
  ])('reads %s', (text, bytes) => {
    expect(parseSize(text)).toBe(bytes);
  });

  it.each(['1.5M', '-1K', '10', '10T', '10k', '10KB', 'M', '', '999999999999G'])(
    'rejects %j',
    (text) => {
      expect(() => parseSize(text)).toThrow(RangeError);
    },
  );
});

describe('duration() and size()', () => {
  it('parse through Zod', () => {
    expect(duration().parse('2s')).toBe(2000);
    expect(duration({ infinity: true }).parse('infinity')).toBe(Infinity);
    expect(size().parse('2K')).toBe(2048);
  });

  it('report an issue instead of throwing, without the input', () => {
    for (const schema of [duration(), size()]) {
      const result = schema.safeParse('hunter2');
      expect(result.success).toBe(false);
      expect(JSON.stringify(result)).not.toContain('hunter2');
    }
    expect(duration().safeParse('infinity').success).toBe(false);
    expect(duration().safeParse(5).success).toBe(false);
    expect(size().safeParse(5).success).toBe(false);
  });
});

describe('cidr()', () => {
  it.each(['10.0.0.0/8', '127.0.0.1/32', '0.0.0.0/0', '::1/128', 'fc00::/7'])('accepts %s', (v) => {
    expect(cidr().parse(v)).toBe(v);
  });

  it.each([
    '10.0.0.0',
    '10.0.0.0/33',
    '::/129',
    '10.0.0/8',
    'example.com/8',
    '10.0.0.0/8/8',
    '10.0.0.0/',
    '10.0.0.0/-1',
    'fe80::%en0/10',
  ])('rejects %s', (v) => {
    expect(cidr().safeParse(v).success).toBe(false);
  });
});
