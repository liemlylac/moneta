import { describe, expect, it } from 'vitest';
import {
  BudgetPayload,
  CategoryPayload,
  Money,
  RecordPayload,
  SCHEMA_VERSION,
  TransactionPayload,
  WalletMetaPayload,
} from '../src/index.js';

describe('SCHEMA_VERSION', () => {
  it('is 1', () => {
    expect(SCHEMA_VERSION).toBe(1);
  });
});

describe('Money', () => {
  it('accepts integers', () => {
    expect(Money.parse(125_000)).toBe(125_000);
    expect(Money.parse(0)).toBe(0);
    expect(Money.parse(-500)).toBe(-500);
  });

  it('rejects floats — money is always an integer in the smallest unit', () => {
    expect(() => Money.parse(125_000.5)).toThrow();
  });
});

describe('TransactionPayload', () => {
  it('parses a minimal valid transaction', () => {
    const parsed = TransactionPayload.parse({
      kind: 'transaction',
      amount: 125_000,
      currency: 'VND',
      occurredAt: 1_754_870_400_000,
    });
    expect(parsed.attachments).toEqual([]);
  });

  it('parses a full transaction with attachments and FX snapshot', () => {
    const input = {
      kind: 'transaction',
      amount: 500,
      currency: 'USD',
      fxRateMicro: 24_500_000,
      occurredAt: 1_754_870_400_000,
      categoryId: '01927000-0000-7000-8000-000000000001',
      note: 'cà phê',
      merchant: 'Highlands',
      attachments: [
        {
          id: '01927000-0000-7000-8000-000000000002',
          wrappedFileKey: 'A'.repeat(96),
          mimeType: 'image/jpeg',
          size: 12_345,
        },
      ],
    };
    expect(TransactionPayload.parse(input)).toEqual(input);
  });

  it('rejects a float amount', () => {
    expect(() =>
      TransactionPayload.parse({
        kind: 'transaction',
        amount: 125_000.5,
        currency: 'VND',
        occurredAt: 1_754_870_400_000,
      }),
    ).toThrow();
  });

  it('rejects a currency code that is not exactly 3 characters', () => {
    expect(() =>
      TransactionPayload.parse({
        kind: 'transaction',
        amount: 1,
        currency: 'VNDD',
        occurredAt: 1_754_870_400_000,
      }),
    ).toThrow();
  });
});

describe('CategoryPayload', () => {
  it('parses a minimal category', () => {
    expect(CategoryPayload.parse({ kind: 'category', name: 'Food' })).toMatchObject({
      kind: 'category',
      name: 'Food',
    });
  });
});

describe('WalletMetaPayload', () => {
  it('parses wallet metadata', () => {
    expect(
      WalletMetaPayload.parse({ kind: 'wallet_meta', name: 'Shared wallet', baseCurrency: 'VND' }),
    ).toMatchObject({ kind: 'wallet_meta' });
  });
});

describe('BudgetPayload', () => {
  it('parses a wallet-wide budget (no categoryId)', () => {
    const parsed = BudgetPayload.parse({
      kind: 'budget',
      amount: 5_000_000,
      currency: 'VND',
      period: 'monthly',
    });
    expect(parsed.categoryId).toBeUndefined();
  });

  it('parses a category-scoped budget', () => {
    expect(
      BudgetPayload.parse({
        kind: 'budget',
        categoryId: '01927000-0000-7000-8000-000000000001',
        amount: 1_000_000,
        currency: 'VND',
        period: 'weekly',
      }),
    ).toMatchObject({ period: 'weekly' });
  });

  it('rejects an unknown period', () => {
    expect(() =>
      BudgetPayload.parse({ kind: 'budget', amount: 1, currency: 'VND', period: 'yearly' }),
    ).toThrow();
  });
});

describe('RecordPayload', () => {
  it('discriminates on kind across all four payload types', () => {
    for (const input of [
      { kind: 'transaction', amount: 1, currency: 'VND', occurredAt: 0 },
      { kind: 'category', name: 'Food' },
      { kind: 'wallet_meta', name: 'Shared', baseCurrency: 'VND' },
      { kind: 'budget', amount: 1, currency: 'VND', period: 'monthly' },
    ]) {
      expect(RecordPayload.parse(input).kind).toBe(input.kind);
    }
  });

  it('rejects an unknown kind', () => {
    expect(() => RecordPayload.parse({ kind: 'not_a_kind' })).toThrow();
  });
});
