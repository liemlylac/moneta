import { z } from 'zod';
import { base64urlBytes, base64urlBytesMatching } from './encoding.js';
import { KeyringHead, MAX_VERSION, Seen } from './record.js';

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

export const UserId = z.string().regex(/^u_[a-z2-7]+$/, 'expected u_<base32>');
export const ServerName = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[a-z0-9.-]+(:[0-9]{1,5})?$/, 'expected a lowercase host, optionally with :port');

export const UserRef = z.object({ userId: UserId, serverName: ServerName }).strict();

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

/** The plaintext inside each `sealedBalances` entry (crypto-spec § Sealed opening balances). */
export const SnapshotBalances = z
  .array(Balance)
  .max(100)
  .refine(
    (items) => new Set(items.map((b) => b.currency)).size === items.length,
    'duplicate currency',
  );

const SnapshotConfig = z.strictObject({
  walletMeta: WalletMetaPayload.omit({ kind: true }).extend({ recordId: CanonicalUuid }).optional(),
  categories: z
    .array(CategoryPayload.omit({ kind: true }).extend({ recordId: CanonicalUuid }))
    .max(200),
  budgets: z.array(BudgetPayload.omit({ kind: true }).extend({ recordId: CanonicalUuid })).max(100),
});

// ct = pad(JSON(balances), 256) and a 16-byte tag.
const SealedBalances = UserRef.extend({
  enc: base64urlBytes(32),
  ct: base64urlBytesMatching(
    (n) => n >= 272 && (n - 16) % 256 === 0,
    'a padded block of 256 bytes and a tag',
  ),
});

export const OpeningSnapshotPayload = z.strictObject({
  kind: z.literal('opening_snapshot'),
  userId: UserId,
  serverName: ServerName,
  historyFrom: Uint.max(MAX_VERSION),
  admissionHash: base64urlBytes(32),
  balanceSealVersion: z.literal(2),
  sealedBalances: z
    .array(SealedBalances)
    .min(1)
    .refine(
      (items) => new Set(items.map((e) => `${e.userId} ${e.serverName}`)).size === items.length,
      'duplicate recipient',
    ),
  config: SnapshotConfig,
  configStale: z.boolean(),
  /** Highest covered dev_seq per device. */
  cut: Seen,
  coveredIds: z.array(CanonicalUuid),
  coveredIdsComplete: z.boolean(),
});

export const LinkedChatPayload = z.strictObject({
  kind: z.literal('linked_chat'),
  chatSpaceId: UuidV7,
});

export type LinkedChatPayload = z.infer<typeof LinkedChatPayload>;
export type Attachment = z.infer<typeof Attachment>;
export type TransactionPayload = z.infer<typeof TransactionPayload>;
export type OpeningSnapshotPayload = z.infer<typeof OpeningSnapshotPayload>;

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
