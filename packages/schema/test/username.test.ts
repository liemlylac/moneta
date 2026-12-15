import { describe, expect, it } from 'vitest';
import { RESERVED_USERNAMES, Username, formatHandle, normalizeUsername } from '../src/index.js';

describe('normalizeUsername', () => {
  it('lowercases', () => {
    expect(normalizeUsername('JohnDoe')).toBe('johndoe');
  });

  it('folds compatibility forms with NFKC', () => {
    expect(normalizeUsername('ｊｏｈｎ')).toBe('john'); // full-width letters
    expect(normalizeUsername('Kim')).toBe('kim'); // KELVIN SIGN
    expect(normalizeUsername('ﬁsh')).toBe('fish'); // ligature
  });
});

describe('Username', () => {
  it('returns the normalised form', () => {
    expect(Username.parse('John.Doe_99-x')).toBe('john.doe_99-x');
    expect(Username.parse('ＡＢＣ')).toBe('abc');
  });

  it('enforces 3 to 32 characters after normalisation', () => {
    expect(Username.parse('abc')).toBe('abc');
    expect(Username.parse('a'.repeat(32))).toBe('a'.repeat(32));
    expect(() => Username.parse('ab')).toThrow();
    expect(() => Username.parse('a'.repeat(33))).toThrow();
    expect(() => Username.parse('')).toThrow();
  });

  it('measures length after folding', () => {
    // U+3392 (SQUARE MHZ) folds to "mhz": one code point, three characters.
    expect(Username.parse('㎒')).toBe('mhz');
  });

  it('rejects forbidden characters', () => {
    for (const name of [
      'john doe',
      'john@doe',
      'jöhn',
      'john:doe',
      'john+1',
      ' john',
      'trần',
      'a/b',
    ]) {
      expect(() => Username.parse(name), name).toThrow();
    }
  });

  it('rejects reserved names, in any case or width', () => {
    expect(RESERVED_USERNAMES.has('admin')).toBe(true);
    expect(() => Username.parse('admin')).toThrow();
    expect(() => Username.parse('ADMIN')).toThrow();
    expect(() => Username.parse('ａｄｍｉｎ')).toThrow();
    expect(() => Username.parse('moneta')).toThrow();
  });

  it('rejects non-strings', () => {
    expect(() => Username.parse(42)).toThrow();
  });
});

describe('formatHandle', () => {
  it('formats @username:server with the normalised username', () => {
    expect(formatHandle('JohnDoe', 'example.com')).toBe('@johndoe:example.com');
  });

  it('rejects an invalid username', () => {
    expect(() => formatHandle('ab', 'example.com')).toThrow();
  });
});
