import { UserId, Username } from '@moneta/schema';
import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

const username = z.string().refine((value) => Username.safeParse(value).data === value);

export const ContactRequest = z.object({ fromUserId: UserId });
export type ContactRequest = z.infer<typeof ContactRequest>;

export const SentRequest = z.object({ userId: UserId, accepted: z.boolean() });
export type SentRequest = z.infer<typeof SentRequest>;

const empty = z.object({});
const params = z.strictObject({ userId: UserId });
const dpop = { role: 'generic', auth: 'dpop' } as const;
const byUser = { ...dpop, params, response: empty } as const;
const block = { ...byUser, path: '/contacts/blocks/{userId}' } as const;

export const CONTACTS_ENDPOINTS = [
  defineEndpoint({
    ...dpop,
    id: 'contacts.request',
    method: 'POST',
    path: '/contacts/requests',
    body: z.union([
      z.strictObject({ userId: UserId, username }),
      z.strictObject({ userId: UserId, inviteToken: z.string().min(1) }),
    ]),
    response: empty,
  }),
  defineEndpoint({
    ...dpop,
    id: 'contacts.list',
    method: 'GET',
    path: '/contacts/requests',
    response: z.object({ requests: z.array(ContactRequest), sent: z.array(SentRequest) }),
  }),
  defineEndpoint({
    ...byUser,
    id: 'contacts.ackSent',
    method: 'DELETE',
    path: '/contacts/sent/{userId}',
  }),
  defineEndpoint({
    ...dpop,
    id: 'contacts.listBlocks',
    method: 'GET',
    path: '/contacts/blocks',
    response: z.object({ userIds: z.array(UserId) }),
  }),
  defineEndpoint({
    ...byUser,
    id: 'contacts.accept',
    method: 'POST',
    path: '/contacts/requests/{userId}/accept',
  }),
  defineEndpoint({
    ...byUser,
    id: 'contacts.ignore',
    method: 'POST',
    path: '/contacts/requests/{userId}/ignore',
  }),
  defineEndpoint({ ...block, id: 'contacts.block', method: 'PUT' }),
  defineEndpoint({ ...block, id: 'contacts.unblock', method: 'DELETE' }),
];
