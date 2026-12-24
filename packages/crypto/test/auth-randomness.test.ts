import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import * as auth from '../src/auth-randomness.js';
import * as root from '../src/index.js';

const { AuthRandomnessError, createPkcePair, generateSsoRandom } = auth;
const { pkceChallenge, recoveryConfirmationIndexes } = auth;

// RFC 7636 appendix B.
const RFC_OCTETS = [
  116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186, 22, 212, 37, 77, 105,
  214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121,
];
const RFC_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RFC_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

function scriptRandom(...chunks: number[][]) {
  return vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation((array) => {
    const out = array as Uint8Array;
    const chunk = chunks.shift();
    if (chunk?.length !== out.length) throw new Error('unexpected random request');
    out.set(chunk);
    return array;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PKCE', () => {
  it('derives the RFC 7636 appendix B challenge', () => {
    expect(pkceChallenge(RFC_VERIFIER)).toBe(RFC_CHALLENGE);
  });

  it('builds the RFC 7636 appendix B pair from its 32 random octets', () => {
    scriptRandom(RFC_OCTETS);
    expect(createPkcePair()).toEqual({ verifier: RFC_VERIFIER, challenge: RFC_CHALLENGE });
  });

  it('returns a fresh, well-formed pair each time', () => {
    const pairs = Array.from({ length: 100 }, () => createPkcePair());
    expect(pairs.every((p) => /^[A-Za-z0-9_-]{43}$/.test(p.verifier))).toBe(true);
    expect(pairs.every((p) => p.challenge === pkceChallenge(p.verifier))).toBe(true);
    expect(new Set(pairs.map((p) => p.verifier)).size).toBe(100);
    expectTypeOf(pairs).toEqualTypeOf<auth.PkcePair[]>();
  });

  it('accepts every unreserved character at both length limits', () => {
    for (const verifier of ['a'.repeat(43), 'Z9-._~'.padEnd(128, 'b')])
      expect(pkceChallenge(verifier)).toHaveLength(43);
  });

  it('rejects a bad length or character without repeating the verifier', () => {
    const stem = 'secret'.padEnd(42, 'x');
    const bad = ['', stem, 'a'.repeat(129)];
    for (const c of ['+', '/', '=', ' ', '\n', 'é']) bad.push(stem + c);
    for (const verifier of bad) {
      let caught: unknown;
      try {
        pkceChallenge(verifier);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AuthRandomnessError);
      expect(String(caught).includes('secret')).toBe(false);
    }
  });
});

describe('generateSsoRandom', () => {
  it('returns 32 fresh bytes', () => {
    const drawn = Array.from({ length: 100 }, () => generateSsoRandom());
    expect(drawn.every((bytes) => bytes.length === 32)).toBe(true);
    expect(new Set(drawn.map((bytes) => bytes.join())).size).toBe(100);
  });

  it('takes all 32 bytes from the platform random source', () => {
    scriptRandom(RFC_OCTETS);
    expect(generateSsoRandom().join() === RFC_OCTETS.join()).toBe(true);
  });
});

describe('recoveryConfirmationIndexes', () => {
  it('returns two distinct in-range indexes in ascending order', () => {
    for (let count = 2; count <= 24; count++) {
      for (let i = 0; i < 50; i++) {
        const [a, b] = recoveryConfirmationIndexes(count);
        expect(Number.isInteger(a) && Number.isInteger(b)).toBe(true);
        expect(a >= 0 && a < b && b < count).toBe(true);
      }
    }
  });

  it('picks every pair of 12 words equally often over the accepted bytes', () => {
    const seen = new Map<string, number>();
    // 252 and 253 are the largest multiples of 12 and 11 that fit in a byte.
    for (let x = 0; x < 12; x++) {
      for (let y = 0; y < 11; y++) {
        scriptRandom([x], [y]);
        const pair = recoveryConfirmationIndexes(12).join();
        seen.set(pair, (seen.get(pair) ?? 0) + 1);
        vi.restoreAllMocks();
      }
    }
    expect(seen.size).toBe(66);
    expect(new Set(seen.values())).toEqual(new Set([2]));
  });

  it('draws again instead of folding a byte above the last full range', () => {
    const spy = scriptRandom([252], [255], [251], [253], [0]);
    expect(recoveryConfirmationIndexes(12)).toEqual([0, 11]);
    expect(spy).toHaveBeenCalledTimes(5);
  });

  it('rejects an invalid word count before drawing', () => {
    const spy = scriptRandom();
    for (const count of [-1, 0, 1, 2.5, 25, 256, Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => recoveryConfirmationIndexes(count), String(count)).toThrow(AuthRandomnessError);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('package root', () => {
  it('exports the same helpers', () => {
    for (const [name, value] of Object.entries(auth))
      expect((root as Record<string, unknown>)[name], name).toBe(value);
    expectTypeOf<root.PkcePair>().toEqualTypeOf<auth.PkcePair>();
  });
});
