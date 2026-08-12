import { z } from 'zod';

export const SCHEMA_VERSION = 1;

/**
 * Money is ALWAYS an integer in the currency's smallest unit (VND = đồng, USD = cent).
 * Never use a float anywhere.
 */
export const Money = z.number().int();

export const TransactionPayload = z.object({
  kind: z.literal('transaction'),
  amount: Money,
  currency: z.string().length(3),
  /** FX rate snapshotted at transaction time, times 1e6 to stay an integer. */
  fxRateMicro: z.number().int().optional(),
  /** Unix seconds. Exists ONLY INSIDE the ciphertext, never as a server column. */
  occurredAt: z.number().int(),
  categoryId: z.string().uuid().optional(),
  note: z.string().max(2000).optional(),
  merchant: z.string().max(200).optional(),
  attachments: z
    .array(
      z.object({
        id: z.string().uuid(),
        wrappedFileKey: z.string(),
        nonce: z.string(),
        mimeType: z.string(),
      }),
    )
    .default([]),
});

export const CategoryPayload = z.object({
  kind: z.literal('category'),
  name: z.string().max(100),
  icon: z.string().optional(),
  color: z.string().optional(),
});

export const WalletMetaPayload = z.object({
  kind: z.literal('wallet_meta'),
  name: z.string().max(100),
  baseCurrency: z.string().length(3),
});

export const BudgetPayload = z.object({
  kind: z.literal('budget'),
  /** Omitted = applies to the whole wallet, not just one category. */
  categoryId: z.string().uuid().optional(),
  amount: Money,
  currency: z.string().length(3),
  period: z.enum(['weekly', 'monthly']),
});

export const RecordPayload = z.discriminatedUnion('kind', [
  TransactionPayload,
  CategoryPayload,
  WalletMetaPayload,
  BudgetPayload,
]);

export type RecordPayload = z.infer<typeof RecordPayload>;
export type TransactionPayload = z.infer<typeof TransactionPayload>;
