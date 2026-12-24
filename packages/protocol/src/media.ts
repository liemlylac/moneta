import { Attachment } from '@moneta/schema';
import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

const objectId = Attachment.shape.id;

export const MediaUrl = z.object({
  url: z.url({ protocol: /^https$/ }),
  expiresAt: z.int().min(0),
});
export type MediaUrl = z.infer<typeof MediaUrl>;

const empty = z.object({});
const rawBytes = z.instanceof(Uint8Array);
const params = z.strictObject({ objectId });
const dpop = { role: 'media', auth: 'dpop' } as const;
// The URL grant is the only authorisation of the local routes.
const local = {
  role: 'media',
  auth: 'none',
  path: '/media/local/{objectId}',
  params,
  query: z.strictObject({ token: z.string().min(1) }),
} as const;

export const MEDIA_ENDPOINTS = [
  defineEndpoint({
    ...dpop,
    id: 'media.presignUpload',
    method: 'POST',
    path: '/media/upload',
    body: z.strictObject({ size: z.int().positive() }),
    response: MediaUrl.extend({ objectId }),
  }),
  defineEndpoint({
    ...dpop,
    id: 'media.completeUpload',
    method: 'POST',
    path: '/media/{objectId}/complete',
    params,
    response: empty,
  }),
  defineEndpoint({
    ...dpop,
    id: 'media.presignDownload',
    method: 'GET',
    path: '/media/{objectId}/download',
    params,
    response: MediaUrl,
  }),
  defineEndpoint({
    ...dpop,
    id: 'media.delete',
    method: 'DELETE',
    path: '/media/{objectId}',
    params,
    response: empty,
  }),
  defineEndpoint({
    ...local,
    id: 'media.localPut',
    method: 'PUT',
    body: rawBytes,
    response: empty,
  }),
  defineEndpoint({ ...local, id: 'media.localGet', method: 'GET', response: rawBytes }),
];
