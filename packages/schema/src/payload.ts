import { z } from 'zod';

export const SCHEMA_VERSION = 1;

/**
 * Money is ALWAYS an integer in the currency's smallest unit (VND = đồng, USD = cent).
 * Never use a float anywhere.
 */
export const Money = z.number().int();

export const Attachment = z.object({
  id: z.string().uuid(),
  wrappedFileKey: z.string(),
  nonce: z.string(),
  mimeType: z.string(),
});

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
  attachments: z.array(Attachment).default([]),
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

export const UserId = z.string().regex(/^u_[a-z2-7]+$/, 'expected u_<base32>');
export const ServerName = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[a-z0-9.-]+(:[0-9]{1,5})?$/, 'expected a lowercase host, optionally with :port');
const Base64Url = z.string().regex(/^[A-Za-z0-9_-]*$/, 'expected base64url without padding');
// A 32-byte Ed25519 public key in unpadded base64url is exactly 43 characters.
const Ed25519PublicKey = Base64Url.length(43);

export const UserRef = z.object({ userId: UserId, serverName: ServerName }).strict();

export const MESSAGE_BODY_MAX_LENGTH = 10_000;

export const MessagePayload = z
  .object({
    kind: z.literal('message'),
    body: z.string().max(MESSAGE_BODY_MAX_LENGTH),
    sentAt: z.number().int().nonnegative().safe(),
    replyTo: z.string().uuid().optional(),
    mentions: z.array(UserRef).max(50).optional(),
    attachments: z.array(Attachment.strict()).max(20).default([]),
    txRef: z.string().uuid().optional(),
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
    umkPub: Ed25519PublicKey,
    verified: z.boolean(),
    pinnedAt: z.number().int().nonnegative(),
  })
  .strict();

export type MessagePayload = z.infer<typeof MessagePayload>;
export type ContactPayload = z.infer<typeof ContactPayload>;
