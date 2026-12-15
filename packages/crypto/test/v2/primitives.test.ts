import { describe, expect, it } from 'vitest';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { hkdf as nobleHkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  EncodingError,
  list,
  lp,
  optional,
  pad,
  text,
  u32be,
  uint,
  unpad,
} from '../../src/v2/encoding.js';
import { hkdf, label, LABELS } from '../../src/v2/kdf.js';
import { AeadError, open, seal, NONCE_LENGTH } from '../../src/v2/aead.js';

const hex = (b: Uint8Array) => bytesToHex(b);

function randomSplit(data: Uint8Array): Uint8Array[] {
  const cuts = [...randomBytes(4)].map((b) => b % (data.length + 1)).sort((a, b) => a - b);
  const parts: Uint8Array[] = [];
  let start = 0;
  for (const cut of [...cuts, data.length]) {
    parts.push(data.slice(start, cut));
    start = cut;
  }
  return parts;
}

describe('encoding', () => {
  it('lp prefixes each field with its u32 big-endian length', () => {
    expect(hex(lp(Uint8Array.of(0xaa), new Uint8Array(0)))).toBe('00000001aa' + '00000000');
  });

  it('lp never maps two different tuples to the same bytes', () => {
    const data = randomBytes(12);
    const seen = new Map<string, string>();
    for (let i = 0; i < 2000; i++) {
      const parts = randomSplit(data);
      const key = hex(lp(...parts));
      const tuple = parts.map(hex).join('|');
      const previous = seen.get(key);
      if (previous !== undefined) expect(previous).toBe(tuple);
      seen.set(key, tuple);
    }
  });

  it('uint is 8-byte big-endian and rejects non-integers', () => {
    expect(hex(uint(1))).toBe('0000000000000001');
    expect(hex(uint(2n ** 64n - 1n))).toBe('ffffffffffffffff');
    expect(() => uint(-1)).toThrow(EncodingError);
    expect(() => uint(1.5)).toThrow(EncodingError);
    expect(() => uint(2n ** 64n)).toThrow(EncodingError);
    expect(() => u32be(2 ** 32)).toThrow(EncodingError);
  });

  it('encodes optional fields and lists', () => {
    expect(hex(optional(undefined))).toBe('00');
    expect(hex(optional(Uint8Array.of(7)))).toBe('0107');
    expect(hex(list([Uint8Array.of(1), Uint8Array.of(2)]))).toBe(
      '00000002' + '0000000101' + '0000000102',
    );
  });

  it('pads to the next multiple of 256 and always adds a byte', () => {
    expect(pad(new Uint8Array(0)).length).toBe(256);
    expect(pad(new Uint8Array(255)).length).toBe(256);
    expect(pad(new Uint8Array(256)).length).toBe(512);
    const m = randomBytes(300);
    expect(unpad(pad(m))).toEqual(m);
  });

  it('unpad rejects malformed padding', () => {
    expect(() => unpad(new Uint8Array(256))).toThrow(EncodingError);
    expect(() => unpad(new Uint8Array(100))).toThrow(EncodingError);
    const tooLong = new Uint8Array(512);
    tooLong[0] = 0x80;
    expect(() => unpad(tooLong)).toThrow(EncodingError);
  });
});

describe('hkdf', () => {
  const ikm = randomBytes(32);

  it('uses the label as info, an empty salt and 32 bytes by default', () => {
    const expected = nobleHkdf(sha256, ikm, undefined, text('moneta:backup:v2'), 32);
    expect(hkdf(ikm, 'moneta:backup:v2')).toEqual(expected);
  });

  it('length-prefixes the label with its context', () => {
    const context = [Uint8Array.of(1, 2), Uint8Array.of(3)];
    const salt = randomBytes(16);
    const expected = nobleHkdf(sha256, ikm, salt, lp(text('moneta:sas:v2'), ...context), 6);
    expect(hkdf(ikm, 'moneta:sas:v2', { salt, context, length: 6 })).toEqual(expected);
  });

  it('every label is ASCII moneta:<purpose>:v2', () => {
    for (const name of LABELS) {
      expect(name).toMatch(/^moneta:[a-z0-9-]+:v2$/);
      expect(label(name).length).toBe(name.length);
    }
  });
});

describe('aead', () => {
  const key = randomBytes(32);
  const aad = lp(text('space'), uint(1));
  const plaintext = text('a transaction');

  it('round-trips', () => {
    const { nonce, ciphertext } = seal(key, plaintext, aad);
    expect(nonce.length).toBe(NONCE_LENGTH);
    expect(open(key, nonce, ciphertext, aad)).toEqual(plaintext);
  });

  it('uses a fresh nonce on every encryption', () => {
    const a = seal(key, plaintext, aad);
    const b = seal(key, plaintext, aad);
    expect(a.nonce).not.toEqual(b.nonce);
    expect(a.ciphertext).not.toEqual(b.ciphertext);
  });

  const flip = (b: Uint8Array, i: number) => {
    const c = b.slice();
    c[i] = (c[i] ?? 0) ^ 0x01;
    return c;
  };

  it('throws on a flipped bit in ciphertext, nonce or AAD', () => {
    const { nonce, ciphertext } = seal(key, plaintext, aad);
    expect(() => open(key, nonce, flip(ciphertext, 0), aad)).toThrow(AeadError);
    expect(() => open(key, nonce, flip(ciphertext, ciphertext.length - 1), aad)).toThrow(AeadError);
    expect(() => open(key, flip(nonce, 5), ciphertext, aad)).toThrow(AeadError);
    expect(() => open(key, nonce, ciphertext, flip(aad, 3))).toThrow(AeadError);
    expect(() => open(flip(key, 0), nonce, ciphertext, aad)).toThrow(AeadError);
  });

  it('rejects wrong key and nonce sizes', () => {
    const { nonce, ciphertext } = seal(key, plaintext, aad);
    expect(() => seal(randomBytes(16), plaintext, aad)).toThrow(AeadError);
    expect(() => open(key, nonce.subarray(0, 12), ciphertext, aad)).toThrow(AeadError);
    expect(() => open(key, nonce, new Uint8Array(4), aad)).toThrow(AeadError);
  });
});
