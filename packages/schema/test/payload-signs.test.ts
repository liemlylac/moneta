import { describe, expect, it } from 'vitest';
import {
  BudgetPayload,
  OpeningSnapshotPayload,
  RecordPayload,
  toBase64url,
  TransactionPayload,
} from '../src/index.js';

const id = '01890a5d-ac96-774b-bcce-b302099a8057';
const budget = { kind: 'budget', amount: 1, currency: 'VND', period: 'monthly' };
const tx = { kind: 'transaction', amount: -5, currency: 'VND', occurredAt: 1, attachments: [] };
const b64 = (n: number) => toBase64url(new Uint8Array(n));
const who = { userId: 'u_abc234', serverName: 'example.com' };
const snapshot = (amount: number) => ({
  kind: 'opening_snapshot',
  ...who,
  historyFrom: 1,
  admissionHash: b64(32),
  balanceSealVersion: 2,
  sealedBalances: [{ ...who, enc: b64(32), ct: b64(272) }],
  configStale: false,
  cut: {},
  coveredIds: [],
  coveredIdsComplete: true,
  config: {
    categories: [],
    budgets: [{ recordId: id, amount, currency: 'VND', period: 'weekly' }],
  },
});

describe('budget amount', () => {
  it.each([0, 1])('accepts %s, on its own and in a snapshot', (amount) => {
    expect(BudgetPayload.parse({ ...budget, amount }).amount).toBe(amount);
    expect(RecordPayload.safeParse({ ...budget, amount }).success).toBe(true);
    expect(OpeningSnapshotPayload.safeParse(snapshot(amount)).success).toBe(true);
    expect(RecordPayload.safeParse(snapshot(amount)).success).toBe(true);
  });

  it.each([-1, 0.5, 2 ** 53])('rejects %s, on its own and in a snapshot', (amount) => {
    expect(BudgetPayload.safeParse({ ...budget, amount }).success).toBe(false);
    expect(RecordPayload.safeParse({ ...budget, amount }).success).toBe(false);
    expect(OpeningSnapshotPayload.safeParse(snapshot(amount)).success).toBe(false);
    expect(RecordPayload.safeParse(snapshot(amount)).success).toBe(false);
  });
});

describe('fxRateMicro', () => {
  it('accepts 1 and an absent rate on a negative amount', () => {
    expect(TransactionPayload.parse({ ...tx, fxRateMicro: 1 }).fxRateMicro).toBe(1);
    expect(TransactionPayload.parse(tx)).toEqual(tx);
  });

  it.each([-1, 0, 0.5, 2 ** 53])('rejects %s', (fxRateMicro) => {
    expect(TransactionPayload.safeParse({ ...tx, fxRateMicro }).success).toBe(false);
    expect(RecordPayload.safeParse({ ...tx, fxRateMicro }).success).toBe(false);
  });
});
