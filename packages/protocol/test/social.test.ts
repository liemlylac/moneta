import { toBase64url } from '@moneta/schema';
import { expect, it } from 'vitest';
import { z } from 'zod';
import * as S from '../src/index.js';

const b64 = (n: number) => toBase64url(new Uint8Array(n).fill(2));
const userId = 'u_abc234';
const identity = { userId, serverName: 'moneta.example.com' };
const signed = <T>(object: T) => ({ object, signature: b64(64) });
const handleClaim = signed({ ...identity, username: 'liem', issuedAt: 1 });
const directory = {
  ...{ ...identity, umkPub: b64(32), uekBinding: signed({ ...identity, uekPub: b64(32) }) },
  ...{ devices: [], revocations: [], rotations: [] },
};
const endpoint = (id: string): S.Endpoint => S.ENDPOINTS.find((e) => e.id === id)!;
const ok = (schema: z.ZodType | undefined, value: unknown) => schema!.safeParse(value).success;
const describeAll = (list: readonly S.Endpoint[]) =>
  list.map((e) => {
    const fields = (['params', 'query', 'body'] as const).filter((key) => e[key]);
    expect(endpoint(e.id)).toBe(e);
    expect([e.role, e.auth]).toEqual(['generic', 'dpop']);
    return `${e.id} ${e.method} ${e.path} ${fields.join()}`;
  });

it('registers exactly the endpoints of § Users and § Contacts', () => {
  expect(describeAll(S.USERS_ENDPOINTS)).toEqual([
    'users.claimUsername PUT /users/username body',
    'users.releaseUsername DELETE /users/username ',
    'users.lookup GET /users/lookup query',
    'users.createInvite POST /users/invites ',
    'users.previewInvite POST /users/invites/preview body',
    'users.getPresenceSettings GET /users/presence-settings ',
    'users.putPresenceSettings PUT /users/presence-settings body',
  ]);
  expect(describeAll(S.CONTACTS_ENDPOINTS)).toEqual([
    'contacts.request POST /contacts/requests body',
    'contacts.list GET /contacts/requests ',
    'contacts.ackSent DELETE /contacts/sent/{userId} params',
    'contacts.listBlocks GET /contacts/blocks ',
    'contacts.accept POST /contacts/requests/{userId}/accept params',
    'contacts.ignore POST /contacts/requests/{userId}/ignore params',
    'contacts.block PUT /contacts/blocks/{userId} params',
    'contacts.unblock DELETE /contacts/blocks/{userId} params',
  ]);
});

it('checks the username, invite and presence forms', () => {
  const claim = endpoint('users.claimUsername').body;
  expect(ok(claim, { handleClaim })).toBe(true);
  const unnormalised = signed({ ...handleClaim.object, username: 'Liem' });
  for (const body of [{ handleClaim: unnormalised }, { handleClaim, extra: 1 }, {}])
    expect(ok(claim, body)).toBe(false);
  const lookup = endpoint('users.lookup');
  expect(ok(lookup.query, { username: 'liem' })).toBe(true);
  for (const username of ['Liem', 'li', '@liem', 'admin'])
    expect(ok(lookup.query, { username })).toBe(false);
  expect(ok(lookup.query, { username: 'liem', server: 'x' })).toBe(false);
  expect(ok(lookup.response, { ...directory, handleClaim })).toBe(true);
  expect(ok(lookup.response, directory)).toBe(false);
  const preview = endpoint('users.previewInvite');
  expect(ok(preview.response, directory)).toBe(true);
  expect(ok(preview.body, { inviteToken: 't' })).toBe(true);
  for (const body of [{ inviteToken: '' }, { inviteToken: 't', userId }])
    expect(ok(preview.body, body)).toBe(false);
  const invite = endpoint('users.createInvite').response;
  expect(ok(invite, { inviteToken: 't', expiresAt: 1 })).toBe(true);
  for (const bad of [{ inviteToken: 't' }, { inviteToken: 't', expiresAt: -1 }])
    expect(ok(invite, bad)).toBe(false);
  const settings = { visibility: 'contacts', hideLastSeen: true };
  const put = endpoint('users.putPresenceSettings').body;
  expect(ok(put, settings)).toBe(true);
  expect(ok(put, { ...settings, extra: 1 })).toBe(false);
  expect(S.PresenceSettings.parse({ ...settings, extra: 1 })).toEqual(settings);
  expect(ok(S.PresenceSettings, { ...settings, visibility: 'all' })).toBe(false);
});

it('checks contact requests and lists', () => {
  const request = endpoint('contacts.request').body;
  expect(ok(request, { userId, username: 'liem' })).toBe(true);
  expect(ok(request, { userId, inviteToken: 't' })).toBe(true);
  for (const body of [
    { userId },
    { userId, username: 'Liem' },
    { userId, inviteToken: '' },
    { userId, username: 'liem', inviteToken: 't' },
    { userId, username: 'liem', note: 'hi' },
    { userId: 'liem', username: 'liem' },
  ])
    expect(ok(request, body)).toBe(false);
  const incoming = { fromUserId: userId };
  const sent = { userId, accepted: false };
  const list = endpoint('contacts.list').response;
  expect(list.parse({ requests: [{ ...incoming, note: 'x' }], sent: [sent] })).toEqual({
    requests: [incoming],
    sent: [sent],
  });
  expect(ok(S.ContactRequest, { fromUserId: 'x' })).toBe(false);
  expect(ok(S.SentRequest, { userId })).toBe(false);
  expect(ok(list, { requests: [] })).toBe(false);
  const blocks = endpoint('contacts.listBlocks').response;
  expect(ok(blocks, { userIds: [userId] })).toBe(true);
  expect(ok(blocks, { userIds: ['x'] })).toBe(false);
  expect(ok(endpoint('contacts.block').params, { userId })).toBe(true);
  expect(ok(endpoint('contacts.block').params, { userId: 'x' })).toBe(false);
});
