import { base64urlBytesMatching, DeviceCert, Envelope, UserId } from '@moneta/schema';
import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

const { spaceId, seq, nonce } = Envelope.shape;
const { deviceId } = DeviceCert.shape;
const ticket = z.string().min(1);
// crypto-spec § Ephemeral events: the plaintext is padded to 256 bytes, then sealed.
const ciphertext = base64urlBytesMatching(
  (n) => n > 16 && (n - 16) % 256 === 0,
  '16 + 256·k bytes (k ≥ 1)',
);
const heartbeat = z.enum(['ping', 'pong']);

export const PresenceState = z.enum(['online', 'idle', 'offline']);
export type PresenceState = z.infer<typeof PresenceState>;

/** The query of the `GET /realtime` upgrade, which has no registry entry. */
export const RealtimeUpgradeQuery = z.strictObject({ ticket });
export type RealtimeUpgradeQuery = z.infer<typeof RealtimeUpgradeQuery>;

export const ServerMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('seq'), spaceId, seq }),
  z.object({
    type: z.literal('ephemeral'),
    spaceId,
    fromUser: UserId,
    fromDevice: deviceId,
    nonce,
    ciphertext,
  }),
  z.object({
    type: z.literal('presence'),
    userId: UserId,
    state: PresenceState,
    lastActive: z.int().min(0).optional(),
  }),
  z.object({ type: z.literal('revoked') }),
  z.object({ type: heartbeat }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;

export const ClientMessage = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('ephemeral.send'),
    spaceId,
    nonce,
    ciphertext,
  }),
  z.strictObject({
    type: z.literal('presence.set'),
    state: PresenceState.exclude(['offline']),
  }),
  z.strictObject({
    type: z.literal('presence.subscribe'),
    userIds: z
      .array(UserId)
      .refine((ids) => new Set(ids).size === ids.length, 'expected distinct user IDs'),
  }),
  z.strictObject({ type: heartbeat }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export const REALTIME_ENDPOINTS = [
  defineEndpoint({
    id: 'realtime.ticket',
    method: 'POST',
    path: '/realtime/ticket',
    role: 'generic',
    auth: 'dpop',
    response: z.object({ ticket }),
  }),
];
