import { describe, expect, it } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { lp, text, uint } from '../../src/v2/encoding.js';
import {
  chainLinkOf,
  checkChainLink,
  GENESIS_PREV_HASH,
  recordAad,
  recordHash,
  RecordError,
  type ChainLink,
  type RecordHeader,
} from '../../src/v2/records.js';

const header: RecordHeader = {
  spaceId: '01890a5d-ac96-774b-bcce-b302099a0001',
  recordId: '01890a5d-ac96-774b-bcce-b302099a0002',
  epoch: 0,
  schemaVersion: 1,
  authorDeviceId: '01890a5d-ac96-774b-bcce-b302099a00d1',
  version: 1,
  devSeq: 1,
  prevHash: GENESIS_PREV_HASH,
};

function link(h: RecordHeader): ChainLink {
  return { ...h, format: 1, nonce: randomBytes(24), ciphertextHash: sha256(randomBytes(40)) };
}

function next(prev: ChainLink, change: Partial<RecordHeader> = {}): RecordHeader {
  return {
    ...prev,
    recordId: '01890a5d-ac96-774b-bcce-b302099a0003',
    devSeq: prev.devSeq + 1,
    prevHash: recordHash(prev, prev.nonce, prev.ciphertextHash),
    ...change,
  };
}

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof RecordError) return error.code;
  }
  return 'none';
};

describe('recordHash', () => {
  it('is SHA-256 of the signed input', () => {
    const l = link(header);
    const signed = lp(text('moneta:record:v2'), uint(1), recordAad(l), l.nonce, l.ciphertextHash);
    expect(recordHash(l, l.nonce, l.ciphertextHash)).toEqual(sha256(signed));
  });

  it('puts prevHash in the AAD', () => {
    const later = { ...header, devSeq: 2, prevHash: new Uint8Array(32).fill(1) };
    expect(recordAad(later)).not.toEqual(
      recordAad({ ...later, prevHash: new Uint8Array(32).fill(2) }),
    );
  });

  it('requires zeros at devSeq 1 and 32 bytes everywhere', () => {
    expect(code(() => recordAad({ ...header, prevHash: new Uint8Array(32).fill(1) }))).toBe(
      'malformed',
    );
    expect(code(() => recordAad({ ...header, devSeq: 2, prevHash: new Uint8Array(31) }))).toBe(
      'malformed',
    );
    expect(
      code(() => recordHash({ ...header, format: 1 }, randomBytes(24), new Uint8Array(31))),
    ).toBe('malformed');
  });

  it('chainLinkOf hashes the ciphertext', () => {
    const ciphertext = randomBytes(64);
    const env = {
      ...header,
      format: 1,
      nonce: randomBytes(24),
      ciphertext,
      signature: randomBytes(64),
    };
    expect(chainLinkOf(env).ciphertextHash).toEqual(sha256(ciphertext));
  });
});

describe('checkChainLink', () => {
  it('accepts consecutive links', () => {
    const first = link(header);
    const second = link(next(first));
    expect(() => {
      checkChainLink(first, second);
    }).not.toThrow();
    expect(() => {
      checkChainLink(second, next(second));
    }).not.toThrow();
  });

  it.each<[string, Partial<RecordHeader>]>([
    ['wrong prev_hash', { prevHash: new Uint8Array(32).fill(9) }],
    ['skipped dev_seq', { devSeq: 3 }],
    ['other device', { authorDeviceId: '01890a5d-ac96-774b-bcce-b302099a00d2' }],
    ['other space', { spaceId: '01890a5d-ac96-774b-bcce-b302099a0009' }],
  ])('flags equivocation on %s', (_, change) => {
    const first = link(header);
    expect(
      code(() => {
        checkChainLink(first, next(first, change));
      }),
    ).toBe('equivocation');
  });
});
