import { expect, it } from 'vitest';
import {
  base64urlBytes,
  base64urlBytesMatching,
  fromBase64url,
  toBase64url,
} from '../src/index.js';

const b = (n: number) => toBase64url(new Uint8Array(n).fill(7));
const ok = (s: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  s.safeParse(v).success;

it('toBase64url / fromBase64url round-trip, unpadded and URL-safe', () => {
  const bytes = Uint8Array.from([251, 255, 190, 0, 1]);
  expect(toBase64url(bytes)).toBe('-_--AAE');
  expect(fromBase64url('-_--AAE')).toEqual(bytes);
  expect(fromBase64url(toBase64url(new Uint8Array()))).toEqual(new Uint8Array());
});

it.each(['AA==', 'a+b/', 'A', 'AB'])('fromBase64url rejects %s', (t) => {
  expect(fromBase64url(t)).toBeUndefined();
});

it('base64urlBytes(n) accepts exactly n bytes; no argument accepts 1 or more', () => {
  expect([31, 32, 33].map((n) => ok(base64urlBytes(32), b(n)))).toEqual([false, true, false]);
  expect([b(1), b(500), ''].map((v) => ok(base64urlBytes(), v))).toEqual([true, true, false]);
  expect(['AA==', 'AB', 12].map((v) => ok(base64urlBytes(1), v))).toEqual([false, false, false]);
});

it('base64urlBytesMatching applies the predicate and names the expectation', () => {
  const even = base64urlBytesMatching((n) => n % 2 === 0, 'an even length');
  expect(ok(even, b(4))).toBe(true);
  expect(JSON.stringify(even.safeParse(b(3)).error?.issues)).toContain('an even length');
});
