import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

// HTTPS, the exact notify path, no credentials, query or fragment.
const NOTIFY_URL = /^https:\/\/[^/?#@\\\s]+\/_moneta\/push\/v1\/notify$/;

export const PusherRegistration = z.strictObject({
  pusherUrl: z
    .string()
    .regex(NOTIFY_URL)
    .refine((url) => z.url().safeParse(url).success, 'expected a URL'),
  appId: z.string().min(1),
  kind: z.enum(['apns', 'fcm', 'unifiedpush']),
  pushToken: z.string().min(1),
});
export type PusherRegistration = z.infer<typeof PusherRegistration>;

const pushers = {
  role: 'generic',
  auth: 'dpop',
  path: '/pushers',
  response: z.object({}),
} as const;

export const PUSHERS_ENDPOINTS = [
  defineEndpoint({ ...pushers, id: 'pushers.register', method: 'POST', body: PusherRegistration }),
  defineEndpoint({ ...pushers, id: 'pushers.delete', method: 'DELETE' }),
];
