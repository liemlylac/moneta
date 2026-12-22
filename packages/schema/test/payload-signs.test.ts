import { describe, expect, it } from 'vitest';
import {
  BalanceAdjustmentPayload,
  BudgetPayload,
  OpeningSnapshotPayload,
  RecordPayload,
  TransactionPayload,
} from '../src/index.js';

const id = '01890a5d-ac96-774b-bcce-b302099a8057';
const budget = { kind: 'budget', amount: 1, currency: 'VND', period: 'monthly' };
const tx = { kind: 'transaction', amount: -5, currency: 'VND', occurredAt: 1, attachments: [] };
const snapshot = (amount: number) => ({
  kind: 'opening_snapshot',
  balances: [{ currency: 'VND', amount: -9 }],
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

describe('signed amounts', () => {
  it('keeps the sign of an adjustment', () => {
    const adjustment = { kind: 'balance_adjustment', currency: 'VND', delta: -1, at: 1 };
    expect(BalanceAdjustmentPayload.parse(adjustment).delta).toBe(-1);
  });
});
