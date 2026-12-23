import { expect, it } from 'vitest';
import { z } from 'zod';
import * as S from '../src/index.js';

const uuid7 = '01938c2a-0000-7000-8000-0000000000e1';
const uuid4 = '01938c2a-0000-4000-8000-0000000000e1';
const userId = 'u_abc234';
const endpoint = (id: string): S.Endpoint => S.ENDPOINTS.find((e) => e.id === id)!;
const ok = (schema: z.ZodType | undefined, value: unknown) => schema!.safeParse(value).success;

it('registers exactly the endpoints of § Spaces, § Media and § Pushers', () => {
  const list: readonly S.Endpoint[] = [
    ...S.SPACES_ENDPOINTS,
    ...S.MEDIA_ENDPOINTS,
    ...S.PUSHERS_ENDPOINTS,
  ];
  expect(
    list.map((e) => {
      const fields = (['params', 'query', 'body'] as const).filter((key) => e[key]);
      expect(endpoint(e.id)).toBe(e);
      return `${e.id} ${e.method} ${e.path} ${e.role} ${e.auth} ${fields.join()}`;
    }),
  ).toEqual([
    'spaces.list GET /spaces generic dpop ',
    'spaces.members GET /spaces/{spaceId}/members generic dpop params',
    'media.presignUpload POST /media/upload media dpop body',
    'media.completeUpload POST /media/{objectId}/complete media dpop params',
    'media.presignDownload GET /media/{objectId}/download media dpop params',
    'media.delete DELETE /media/{objectId} media dpop params',
    'media.localPut PUT /media/local/{objectId} media none params,query,body',
    'media.localGet GET /media/local/{objectId} media none params,query',
    'pushers.register POST /pushers generic dpop body',
    'pushers.delete DELETE /pushers generic dpop ',
  ]);
  expect(new Set(S.ENDPOINTS.map((e) => e.id)).size).toBe(S.ENDPOINTS.length);
});

it('checks the space listing and members', () => {
  const space = { spaceId: uuid7, kind: 'chat', homeServer: 'example.com', headSeq: 0 };
  const list = endpoint('spaces.list').response;
  expect(list.parse({ spaces: [{ ...space, name: 'x' }] })).toEqual({ spaces: [space] });
  expect(ok(S.SpaceListing, { ...space, parentSpaceId: uuid7 })).toBe(true);
  for (const bad of [
    { spaceId: uuid4 },
    { kind: 'group' },
    { parentSpaceId: uuid4 },
    { homeServer: 'Example.com' },
    { headSeq: -1 },
  ])
    expect(ok(list, { spaces: [{ ...space, ...bad }] })).toBe(false);
  const members = endpoint('spaces.members');
  expect(ok(members.params, { spaceId: uuid7 })).toBe(true);
  expect(ok(members.params, { spaceId: uuid4 })).toBe(false);
  expect(ok(members.response, { members: [{ userId, role: 'admin' }] })).toBe(true);
  for (const member of [{ userId, role: 'owner' }, { userId: 'x', role: 'member' }, { userId }])
    expect(ok(members.response, { members: [member] })).toBe(false);
});

it('checks the media forms', () => {
  const url = { url: 'https://s3.example.com/o?sig=1', expiresAt: 1 };
  const upload = endpoint('media.presignUpload');
  expect(ok(upload.body, { size: 1 })).toBe(true);
  for (const body of [{ size: 0 }, { size: 1.5 }, {}, { size: 1, spaceId: uuid7 }])
    expect(ok(upload.body, body)).toBe(false);
  expect(ok(upload.response, { ...url, objectId: uuid4 })).toBe(true);
  expect(ok(upload.response, url)).toBe(false);
  expect(ok(S.MediaUrl, url)).toBe(true);
  for (const bad of [{ url: 'http://example.com' }, { url: '/o' }, { expiresAt: -1 }])
    expect(ok(S.MediaUrl, { ...url, ...bad })).toBe(false);
  expect(ok(endpoint('media.delete').params, { objectId: uuid4 })).toBe(true);
  expect(ok(endpoint('media.delete').params, { objectId: '../x' })).toBe(false);
  const put = endpoint('media.localPut');
  expect(ok(put.query, { token: 't' })).toBe(true);
  for (const query of [{ token: '' }, {}, { token: 't', x: '1' }])
    expect(ok(put.query, query)).toBe(false);
  expect(ok(put.body, new Uint8Array(1))).toBe(true);
  expect(ok(put.body, 'bytes')).toBe(false);
  expect(ok(endpoint('media.localGet').response, {})).toBe(false);
});

it('accepts only a notify URL and no space or content field', () => {
  const pusher = {
    pusherUrl: 'https://push.example.com:8443/_moneta/push/v1/notify',
    ...{ appId: 'app', kind: 'apns', pushToken: 't' },
  };
  const body = endpoint('pushers.register').body;
  expect(ok(body, pusher)).toBe(true);
  expect(Object.keys(S.PusherRegistration.shape)).toEqual(Object.keys(pusher));
  const path = '/_moneta/push/v1/notify';
  for (const pusherUrl of [
    `http://push.example.com${path}`,
    `https://user@push.example.com${path}`,
    `https://push.example.com${path}?a=1`,
    `https://push.example.com${path}#a`,
    `https://push.example.com${path}/`,
    `https://push.example.com/x${path}`,
    `https://push.example.com:99999${path}`,
    `https://${path}`,
  ])
    expect(ok(body, { ...pusher, pusherUrl })).toBe(false);
  for (const bad of [
    { appId: '' },
    { kind: 'sms' },
    { pushToken: '' },
    { spaceId: uuid7 },
    { body: 'hi' },
  ])
    expect(ok(body, { ...pusher, ...bad })).toBe(false);
});
