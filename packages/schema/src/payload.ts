import { z } from 'zod';
import { base64urlBytes } from './encoding.js';
import { KeyringHead } from './record.js';

export const SCHEMA_VERSION = 1;

/**
 * Money is ALWAYS an integer in the currency's smallest unit (VND = đồng, USD = cent).
 * Never use a float anywhere.
 */
export const Money = z.number().int();
export const Currency = z.string().regex(/^[A-Z]{3}$/, 'expected three uppercase letters');

const Uint = z.number().int().nonnegative();
// record.ts owns the canonical lowercase uuid form.
const CanonicalUuid = KeyringHead.shape.recordId;
const UuidV7 = CanonicalUuid.regex(/^.{14}7.{4}[89ab]/, 'expected a UUIDv7');

export const Attachment = z.strictObject({
  id: CanonicalUuid,
  mimeType: z.string(),
  size: Uint,
  wrappedFileKey: base64urlBytes(72),
});

export const TransactionPayload = z.strictObject({
  kind: z.literal('transaction'),
  amount: Money,
  currency: Currency,
  /** FX rate snapshotted at transaction time, times 1e6 to stay an integer. */
  fxRateMicro: z.number().int().positive().optional(),
  /** Unix milliseconds. Exists ONLY INSIDE the ciphertext, never as a server column. */
  occurredAt: Uint,
  categoryId: CanonicalUuid.optional(),
  note: z.string().max(2000).optional(),
  merchant: z.string().max(200).optional(),
  attachments: z.array(Attachment).max(20).default([]),
});

export const CategoryPayload = z.strictObject({
  kind: z.literal('category'),
  name: z.string().max(100),
  icon: z.string().optional(),
  color: z.string().optional(),
});

export const WalletMetaPayload = z.strictObject({
  kind: z.literal('wallet_meta'),
  name: z.string().max(100),
  baseCurrency: Currency,
});

export const BudgetPayload = z.strictObject({
  kind: z.literal('budget'),
  /** Omitted = applies to the whole wallet, not just one category. */
  categoryId: CanonicalUuid.optional(),
  amount: Money.nonnegative(),
  currency: Currency,
  period: z.enum(['weekly', 'monthly']),
});

const Balance = z.strictObject({ currency: Currency, amount: Money });

const SnapshotConfig = z.strictObject({
  walletMeta: WalletMetaPayload.omit({ kind: true }).optional(),
  categories: z
    .array(CategoryPayload.omit({ kind: true }).extend({ recordId: CanonicalUuid }))
    .max(200),
  budgets: z.array(BudgetPayload.omit({ kind: true }).extend({ recordId: CanonicalUuid })).max(100),
});

export const OpeningSnapshotPayload = z.strictObject({
  kind: z.literal('opening_snapshot'),
  balances: z
    .array(Balance)
    .max(100)
    .refine(
      (items) => new Set(items.map((b) => b.currency)).size === items.length,
      'duplicate currency',
    ),
  config: SnapshotConfig,
});

export const BalanceAdjustmentPayload = z.strictObject({
  kind: z.literal('balance_adjustment'),
  currency: Currency,
  delta: Money.refine((delta) => delta !== 0, 'delta must not be zero'),
  /** When the edit was made, never the edited record's occurredAt (pre-join date). */
  at: Uint,
});

export const LinkedChatPayload = z.strictObject({
  kind: z.literal('linked_chat'),
  chatSpaceId: UuidV7,
});

export type LinkedChatPayload = z.infer<typeof LinkedChatPayload>;
export type Attachment = z.infer<typeof Attachment>;
export type TransactionPayload = z.infer<typeof TransactionPayload>;
export type OpeningSnapshotPayload = z.infer<typeof OpeningSnapshotPayload>;
export type BalanceAdjustmentPayload = z.infer<typeof BalanceAdjustmentPayload>;

export const UserId = z.string().regex(/^u_[a-z2-7]+$/, 'expected u_<base32>');
export const ServerName = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[a-z0-9.-]+(:[0-9]{1,5})?$/, 'expected a lowercase host, optionally with :port');

export const UserRef = z.object({ userId: UserId, serverName: ServerName }).strict();

export const MESSAGE_BODY_MAX_LENGTH = 10_000;

export const MessagePayload = z
  .object({
    kind: z.literal('message'),
    body: z.string().max(MESSAGE_BODY_MAX_LENGTH),
    sentAt: Uint,
    replyTo: CanonicalUuid.optional(),
    mentions: z.array(UserRef).max(50).optional(),
    attachments: z.array(Attachment).max(20).default([]),
    txRef: CanonicalUuid.optional(),
  })
  .strict()
  .refine(
    (m) => m.body.length > 0 || m.attachments.length > 0,
    'a message needs a body or an attachment',
  );

export const ContactPayload = z
  .object({
    kind: z.literal('contact'),
    userId: UserId,
    serverName: ServerName,
    umkPub: base64urlBytes(32),
    verified: z.boolean(),
    pinnedAt: Uint,
  })
  .strict();

export type MessagePayload = z.infer<typeof MessagePayload>;
export type ContactPayload = z.infer<typeof ContactPayload>;
