import { SignedHandleClaim, Username } from '@moneta/schema';
import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';
import { Directory } from './keys.js';

// `Username` normalises; the wire takes the canonical form only.
const username = z.string().refine((value) => Username.safeParse(value).data === value);
const inviteToken = z.string().min(1);

export const PresenceSettings = z.object({
  visibility: z.enum(['contacts_and_members', 'contacts', 'nobody']),
  hideLastSeen: z.boolean(),
});
export type PresenceSettings = z.infer<typeof PresenceSettings>;

const empty = z.object({});
const dpop = { role: 'generic', auth: 'dpop' } as const;
const name = { ...dpop, path: '/users/username' } as const;
const presence = { ...dpop, path: '/users/presence-settings' } as const;

export const USERS_ENDPOINTS = [
  defineEndpoint({
    ...name,
    id: 'users.claimUsername',
    method: 'PUT',
    body: z.strictObject({ handleClaim: SignedHandleClaim }),
    response: empty,
  }),
  defineEndpoint({ ...name, id: 'users.releaseUsername', method: 'DELETE', response: empty }),
  defineEndpoint({
    ...dpop,
    id: 'users.lookup',
    method: 'GET',
    path: '/users/lookup',
    query: z.strictObject({ username }),
    response: Directory.required({ handleClaim: true }),
  }),
  defineEndpoint({
    ...dpop,
    id: 'users.createInvite',
    method: 'POST',
    path: '/users/invites',
    response: z.object({ inviteToken, expiresAt: z.int().min(0) }),
  }),
  defineEndpoint({
    ...dpop,
    id: 'users.previewInvite',
    method: 'POST',
    path: '/users/invites/preview',
    body: z.strictObject({ inviteToken }),
    response: Directory,
  }),
  defineEndpoint({
    ...presence,
    id: 'users.getPresenceSettings',
    method: 'GET',
    response: PresenceSettings,
  }),
  defineEndpoint({
    ...presence,
    id: 'users.putPresenceSettings',
    method: 'PUT',
    body: z.strictObject(PresenceSettings.shape),
    response: empty,
  }),
];
