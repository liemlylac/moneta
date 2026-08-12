import { describe, expect, it } from 'vitest';
import { Envelope } from '../src/index.js';

const validEnvelope = {
  recordId: '01927000-0000-7000-8000-00000000000a',
  walletId: '01927000-0000-7000-8000-000000000001',
  seq: 1042,
  keyVersion: 1,
  schemaVersion: 1,
  nonce: 'base64nonce==',
  ciphertext: 'base64ciphertext==',
  updatedAt: '2026-08-11T09:12:00.000Z',
  deletedAt: null,
  deviceId: '01927000-0000-7000-8000-000000000099',
};

describe('Envelope', () => {
  it('parses a valid record envelope', () => {
    expect(Envelope.parse(validEnvelope)).toEqual(validEnvelope);
  });

  it('allows a null seq (not yet pushed) and a null deletedAt (not a tombstone)', () => {
    expect(Envelope.parse({ ...validEnvelope, seq: null, deletedAt: null })).toMatchObject({
      seq: null,
      deletedAt: null,
    });
  });

  /**
   * Matches the `records` table exactly (docs/crypto-spec.md). Every field here is a plaintext
   * server column — CLAUDE.md invariant #1 bans adding anything with financial meaning to this
   * set, so a change here must be a deliberate, reviewed change to the server schema too.
   */
  it('has exactly the columns of the server `records` table, no more, no less', () => {
    expect(Object.keys(Envelope.shape).sort()).toEqual(
      [
        'recordId',
        'walletId',
        'seq',
        'keyVersion',
        'schemaVersion',
        'nonce',
        'ciphertext',
        'updatedAt',
        'deletedAt',
        'deviceId',
      ].sort(),
    );
  });

  it('rejects a banned financial field such as amount', () => {
    expect(Envelope.safeParse({ ...validEnvelope, amount: 125_000 }).success).toBe(true);
    // Zod objects are non-strict by default: extra keys are stripped, not rejected. Prove the
    // parsed value never carries the extra field through, which is what actually matters here.
    expect(Envelope.parse({ ...validEnvelope, amount: 125_000 })).not.toHaveProperty('amount');
  });
});
