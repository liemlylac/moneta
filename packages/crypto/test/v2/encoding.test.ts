import { describe, expect, it } from 'vitest';
import { bytesToHex } from '@noble/hashes/utils.js';
import { lp, text } from '../../src/v2/encoding.js';

describe('text', () => {
  it('is UTF-8 and never normalises', () => {
    expect(bytesToHex(text('é'))).toBe('c3a9');
    expect(bytesToHex(text('é'))).toBe('65cc81');
    expect(text('é')).not.toEqual(text('é'));
  });

  it('encodes the empty string as an empty field', () => {
    expect(bytesToHex(lp(text('')))).toBe('00000000');
  });
});
