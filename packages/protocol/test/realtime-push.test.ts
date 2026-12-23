import { toBase64url } from '@moneta/schema';
import { expect, it } from 'vitest';
import { z } from 'zod';
import * as S from '../src/index.js';

const b64 = (n: number) => toBase64url(new Uint8Array(n).fill(2));
const uuid7 = '01938c2a-0000-7000-8000-0000000000e1';
const uuid4 = '01938c2a-0000-4000-8000-0000000000e1';
const userId = 'u_abc234';
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

const sealed = { spaceId: uuid7, nonce: b64(24), ciphertext: b64(272) };
const send = { type: 'ephemeral.send', ...sealed };
const ephemeral = { type: 'ephemeral', ...sealed, fromUser: userId, fromDevice: uuid7 };
const seq = { type: 'seq', spaceId: uuid7, seq: 1 };
const presence = { type: 'presence', userId, state: 'online', lastActive: 0 };
const fromServer = [seq, ephemeral, presence, { type: 'revoked' }, { type: 'ping' }];
const fromClient = [
  send,
  { type: 'presence.set', state: 'online' },
  { type: 'presence.subscribe', userIds: [userId, 'u_abc235'] },
  { type: 'ping' },
];

it('registers the ticket endpoint and checks the ticket', () => {
  const [ticket] = S.REALTIME_ENDPOINTS;
  expect(S.REALTIME_ENDPOINTS).toHaveLength(1);
  expect(S.ENDPOINTS).toContain(ticket);
  const { response, ...rest } = ticket!;
  expect(rest).toEqual({
    id: 'realtime.ticket',
    method: 'POST',
    path: '/realtime/ticket',
    role: 'generic',
    auth: 'dpop',
  });
  expect(response.parse({ ticket: 't', extra: 1 })).toEqual({ ticket: 't' });
  for (const bad of [{}, { ticket: '' }]) expect(ok(response, bad)).toBe(false);
  expect(ok(S.RealtimeUpgradeQuery, { ticket: 't' })).toBe(true);
  for (const bad of [{}, { ticket: '' }, { ticket: 't', x: 1 }])
    expect(ok(S.RealtimeUpgradeQuery, bad)).toBe(false);
});

it('reads server messages, stripping unknown fields', () => {
  for (const message of [...fromServer, { type: 'pong' }])
    expect(S.ServerMessage.parse({ ...message, extra: 1 })).toEqual(message);
  expect(ok(S.ServerMessage, { type: 'presence', userId, state: 'idle' })).toBe(true);
  expect(ok(S.ServerMessage, { ...presence, state: 'offline' })).toBe(true);
  for (const message of [seq, ephemeral, presence])
    for (const key of Object.keys(message).filter((k) => k !== 'lastActive'))
      expect(ok(S.ServerMessage, { ...message, [key]: undefined })).toBe(false);
  for (const bad of [
    { ...seq, spaceId: uuid4 },
    { ...seq, seq: 0 },
    { ...ephemeral, spaceId: uuid4 },
    { ...ephemeral, fromUser: 'liem' },
    { ...ephemeral, fromDevice: uuid4 },
    { ...ephemeral, nonce: b64(23) },
    { ...ephemeral, ciphertext: b64(16) },
    { ...ephemeral, ciphertext: b64(271) },
    { ...presence, userId: 'liem' },
    { ...presence, state: 'away' },
    { ...presence, lastActive: -1 },
    { ...presence, lastActive: 1.5 },
    send,
  ])
    expect(ok(S.ServerMessage, bad)).toBe(false);
});

it('accepts only closed client messages', () => {
  for (const message of [...fromClient, { type: 'pong' }]) {
    expect(S.ClientMessage.parse(message)).toEqual(message);
    expect(ok(S.ClientMessage, { ...message, extra: 1 })).toBe(false);
    for (const key of Object.keys(message))
      expect(ok(S.ClientMessage, { ...message, [key]: undefined })).toBe(false);
  }
  expect(ok(S.ClientMessage, { type: 'presence.set', state: 'idle' })).toBe(true);
  expect(ok(S.ClientMessage, { type: 'presence.subscribe', userIds: [] })).toBe(true);
  for (const bad of [
    { ...send, fromUser: userId },
    { ...send, spaceId: uuid4 },
    { ...send, nonce: b64(25) },
    { ...send, ciphertext: b64(256) },
    { type: 'presence.set', state: 'offline' },
    { type: 'presence.subscribe', userIds: ['liem'] },
    { type: 'presence.subscribe', userIds: [userId, userId] },
    ...[seq, ephemeral, presence, { type: 'revoked' }],
  ])
    expect(ok(S.ClientMessage, bad)).toBe(false);
});

const notify = { appId: 'app', kind: 'apns', pushToken: 't', counter: 0 };

it('describes the notify API outside the client API', () => {
  const { body, response, ...rest } = S.PUSH_NOTIFY;
  expect(rest).toEqual({
    id: 'push.notify',
    method: 'POST',
    path: '/_moneta/push/v1/notify',
    auth: 'none',
  });
  expect([body, response]).toEqual([S.PushNotifyRequest, S.PushNotifyResponse]);
  const { counter: _, ...target } = notify;
  const pusherUrl = `https://push.example.com${S.PUSH_NOTIFY.path}`;
  expect(ok(S.PusherRegistration, { ...target, pusherUrl })).toBe(true);
});

it('checks the notify request and response', () => {
  for (const kind of ['apns', 'fcm', 'unifiedpush'])
    expect(ok(S.PushNotifyRequest, { ...notify, kind })).toBe(true);
  for (const bad of [
    { appId: '' },
    { appId: undefined },
    { kind: 'sms' },
    { pushToken: '' },
    { pushToken: undefined },
    { counter: -1 },
    { counter: 1.5 },
    { counter: undefined },
    { spaceId: uuid7 },
    { sender: userId },
    { body: 'hi' },
  ])
    expect(ok(S.PushNotifyRequest, { ...notify, ...bad })).toBe(false);
  const rejected = { rejected: ['t'] };
  expect(S.PushNotifyResponse.parse({ ...rejected, extra: 1 })).toEqual(rejected);
  expect(ok(S.PushNotifyResponse, { rejected: [] })).toBe(true);
  for (const bad of [{}, { rejected: 't' }, { rejected: [''] }])
    expect(ok(S.PushNotifyResponse, bad)).toBe(false);
});

it('gives no push DTO a space, sender or content field', () => {
  expect(Object.keys(S.PushNotifyRequest.shape)).toEqual(Object.keys(notify));
  expect(Object.keys(S.PushNotifyResponse.shape)).toEqual(['rejected']);
  expect(Object.keys(S.PusherRegistration.shape)).toEqual([
    'pusherUrl',
    'appId',
    'kind',
    'pushToken',
  ]);
});

it('gives each socket message only the specified fields', () => {
  const fields = (union: typeof S.ServerMessage | typeof S.ClientMessage) =>
    union.options.map((option) => Object.keys(option.shape).join());
  expect(fields(S.ServerMessage)).toEqual([
    'type,spaceId,seq',
    'type,spaceId,fromUser,fromDevice,nonce,ciphertext',
    'type,userId,state,lastActive',
    'type',
    'type',
  ]);
  expect(fields(S.ClientMessage)).toEqual([
    'type,spaceId,nonce,ciphertext',
    'type,state',
    'type,userIds',
    'type',
  ]);
});
