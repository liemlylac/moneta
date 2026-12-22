import { z } from 'zod';
import { base64urlBytes, base64urlBytesMatching } from './encoding.js';
import { ServerName, UserId } from './payload.js';

export const MAX_SPACE_USERS = 6;

export const Role = z.enum(['admin', 'member']);
const Epoch = z
  .number()
  .int()
  .min(0)
  .max(2 ** 31 - 1);
const distinctUsers = (items: { userId: string; serverName: string }[]) =>
  new Set(items.map((u) => `${u.userId} ${u.serverName}`)).size === items.length;

export const Member = z
  .object({ userId: UserId, serverName: ServerName, role: Role, historyFrom: Epoch.optional() })
  .strict();

export const MembershipPayload = z
  .object({
    kind: z.literal('membership'),
    action: z.enum(['add', 'remove', 'role']),
    userId: UserId,
    serverName: ServerName,
    role: Role,
    historyFrom: Epoch.optional(),
  })
  .strict();

export const SealedEntry = z
  .object({
    userId: UserId,
    serverName: ServerName,
    role: Role,
    enc: base64urlBytes(32),
    ct: base64urlBytes(81),
  })
  .strict();

export const EpochPayload = z
  .object({
    kind: z.literal('epoch'),
    epoch: Epoch,
    sealed: z.array(SealedEntry).min(1).max(MAX_SPACE_USERS).refine(distinctUsers),
  })
  .strict();

export const KeySharePayload = z
  .object({
    kind: z.literal('key_share'),
    userId: UserId,
    serverName: ServerName,
    enc: base64urlBytes(32),
    ct: base64urlBytesMatching(
      (n) => n > 20 && (n - 20) % 85 === 0,
      '20 + 85·n bytes (n ≥ 1: list of { epoch, bundle } plus the tag)',
    ),
  })
  .strict();

export const MemberListPayload = z
  .object({
    kind: z.literal('member_list'),
    members: z.array(Member).min(1).max(MAX_SPACE_USERS).refine(distinctUsers),
  })
  .strict();

export const KeyringPayload = z.discriminatedUnion('kind', [
  MembershipPayload,
  EpochPayload,
  KeySharePayload,
  MemberListPayload,
]);

export type Role = z.infer<typeof Role>;
export type Member = z.infer<typeof Member>;
export type MembershipPayload = z.infer<typeof MembershipPayload>;
export type SealedEntry = z.infer<typeof SealedEntry>;
export type EpochPayload = z.infer<typeof EpochPayload>;
export type KeySharePayload = z.infer<typeof KeySharePayload>;
export type MemberListPayload = z.infer<typeof MemberListPayload>;
export type KeyringPayload = z.infer<typeof KeyringPayload>;
