import {
  BackupBlob,
  base64urlBytes,
  DeviceCert,
  fromBase64url,
  SignedDeviceCert,
  SignedDeviceHistory,
  SignedDeviceRevocation,
  SignedHandleClaim,
  SignedUekBinding,
  SignedUmkRotation,
  UserId,
} from '@moneta/schema';
import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

export const MAX_PENDING_ESCROW_PAIRS = 3;
export const MAX_INBOX_PAGE = 25;

const text = z.string().min(1);
const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'expected a UUID');
const { deviceId, serverName } = DeviceCert.shape;
const publicKey = base64urlBytes(32);
const registrationRequest = base64urlBytes(32);
const registrationResponse = base64urlBytes(64);
const registrationRecord = base64urlBytes(192);
const loginRequest = base64urlBytes(96);
const loginResponse = base64urlBytes(320);
const loginFinish = base64urlBytes(64);
const sealedPepper = base64urlBytes(73).refine(
  (value) => fromBase64url(value)?.[0] === 2,
  'unsupported version',
);

export const Directory = z.object({
  userId: UserId,
  serverName,
  umkPub: publicKey,
  uekBinding: SignedUekBinding,
  devices: z.array(SignedDeviceCert),
  histories: z.array(SignedDeviceHistory).optional(),
  revocations: z.array(SignedDeviceRevocation),
  rotations: z.array(SignedUmkRotation),
  handleClaim: SignedHandleClaim.optional(),
});
export type Directory = z.infer<typeof Directory>;

export const OwnPublicKeys = z.discriminatedUnion('status', [
  z.object({ status: z.literal('empty') }),
  Directory.pick({ umkPub: true, uekBinding: true, rotations: true }).extend({
    status: z.literal('published'),
  }),
]);
export type OwnPublicKeys = z.infer<typeof OwnPublicKeys>;

export const InboxAddress = z.union([
  z.strictObject({ userId: UserId, deviceId }),
  z.strictObject({ ephPubNew: publicKey }),
]);
export type InboxAddress = z.infer<typeof InboxAddress>;

const inboxType = z.enum(['sas', 'verify', 'link']);
// The size cap is server configuration, refused as `message_too_large`.
const ciphertext = base64urlBytes();

export const InboxItem = z.object({
  messageId: uuid,
  type: inboxType,
  fromDeviceId: deviceId.optional(),
  ciphertext,
});
export type InboxItem = z.infer<typeof InboxItem>;

// Entries are parsed one by one, so a bad one never hides the others.
export const InboxPage = z.object({ messages: z.array(z.unknown()).max(MAX_INBOX_PAGE) });
export type InboxPage = z.infer<typeof InboxPage>;

export type InboxEntry =
  { ok: true; item: InboxItem } | { ok: false; reason: 'malformed'; messageId?: string };

export function parseInboxItem(value: unknown): InboxEntry {
  const parsed = InboxItem.safeParse(value);
  if (parsed.success) return { ok: true, item: parsed.data };
  const named = z.object({ messageId: uuid }).safeParse(value);
  return { ok: false, reason: 'malformed', ...named.data };
}

const mailbox = { ephPubNew: publicKey.optional() };
const messageIds = z
  .array(uuid)
  .min(1)
  .max(MAX_INBOX_PAGE)
  .refine((ids) => new Set(ids).size === ids.length, 'duplicate messageId');

const empty = z.object({});
const dpop = <
  const I extends string,
  const M extends 'GET' | 'POST' | 'PUT' | 'DELETE',
  const P extends string,
>(
  id: I,
  method: M,
  path: P,
) => ({ id, method, path, role: 'keys', auth: 'dpop' }) as const;

export const KEYS_ENDPOINTS = [
  defineEndpoint({
    ...dpop('keys.firstUpload', 'PUT', '/keys/self/initial'),
    body: z.strictObject({
      umkPub: publicKey,
      uekBinding: SignedUekBinding,
      backupBlob: BackupBlob,
      certificate: SignedDeviceCert,
    }),
    response: empty,
  }),
  defineEndpoint({
    ...dpop('keys.ownPublic', 'GET', '/keys/self/public'),
    response: OwnPublicKeys,
  }),
  defineEndpoint({
    ...dpop('keys.directory', 'GET', '/keys/directory/{userId}'),
    params: z.strictObject({ userId: UserId }),
    response: Directory,
  }),
  defineEndpoint({
    ...dpop('keys.getBackup', 'GET', '/keys/self/backup'),
    response: z.object({ backupBlob: BackupBlob }),
  }),
  defineEndpoint({
    ...dpop('keys.putBackup', 'PUT', '/keys/self/backup'),
    body: z.strictObject({ umkPub: publicKey, backupBlob: BackupBlob }),
    response: empty,
  }),
  defineEndpoint({
    ...dpop('keys.publishRevocation', 'PUT', '/keys/self/revocations/{deviceId}'),
    params: z.strictObject({ deviceId }),
    body: z.strictObject({ revocation: SignedDeviceRevocation }),
    response: empty,
  }),
  defineEndpoint({
    ...dpop('keys.publishRotation', 'POST', '/keys/self/rotations'),
    body: z.strictObject({
      rotation: SignedUmkRotation,
      uekBinding: SignedUekBinding,
      devices: z.array(SignedDeviceCert),
      histories: z.array(SignedDeviceHistory).optional(),
      revocations: z.array(SignedDeviceRevocation).optional(),
      backupBlob: BackupBlob,
      handleClaim: SignedHandleClaim.optional(),
    }),
    response: empty,
  }),
  defineEndpoint({
    ...dpop('keys.inboxSend', 'POST', '/keys/inbox'),
    body: z.strictObject({ to: InboxAddress, type: inboxType, ciphertext }),
    response: z.object({ messageId: uuid }),
  }),
  defineEndpoint({
    ...dpop('keys.inboxList', 'POST', '/keys/inbox/list'),
    body: z.strictObject(mailbox),
    response: InboxPage,
  }),
  defineEndpoint({
    ...dpop('keys.inboxAck', 'POST', '/keys/inbox/ack'),
    body: z.strictObject({ ...mailbox, messageIds }),
    response: empty,
  }),
  defineEndpoint({
    ...dpop('keys.escrowRegisterStart', 'POST', '/keys/escrow/register/start'),
    body: z.strictObject({ registrationRequest, keepPairId: uuid.optional() }),
    response: z.object({ flowId: text, registrationResponse }),
  }),
  defineEndpoint({
    ...dpop('keys.escrowRegisterFinish', 'POST', '/keys/escrow/register/finish'),
    body: z.strictObject({ flowId: text, registrationRecord }),
    response: z.object({ pairId: uuid }),
  }),
  defineEndpoint({
    ...dpop('keys.escrowPairs', 'GET', '/keys/escrow/pairs'),
    response: z.object({
      activePairId: uuid.optional(),
      pendingPairIds: z.array(uuid).max(MAX_PENDING_ESCROW_PAIRS),
    }),
  }),
  defineEndpoint({
    ...dpop('keys.escrowCheckStart', 'POST', '/keys/escrow/check/start'),
    body: z.strictObject({ pairId: uuid, loginRequest }),
    response: z.object({ flowId: text, loginResponse }),
  }),
  defineEndpoint({
    ...dpop('keys.escrowCheckFinish', 'POST', '/keys/escrow/check/finish'),
    body: z.strictObject({ flowId: text, loginFinish }),
    response: z.object({ sealedPepper, status: z.enum(['active', 'pending']) }),
  }),
  defineEndpoint({
    ...dpop('keys.escrowConfirm', 'POST', '/keys/escrow/confirm'),
    body: z.strictObject({ pairId: uuid, flowId: text }),
    response: empty,
  }),
  defineEndpoint({ ...dpop('keys.escrowDelete', 'DELETE', '/keys/escrow'), response: empty }),
];
