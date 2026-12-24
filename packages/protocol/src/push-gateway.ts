import { z } from 'zod';
import { PusherRegistration } from './pushers.js';

const { appId, kind, pushToken } = PusherRegistration.shape;

export const PushNotifyRequest = z.strictObject({
  appId,
  kind,
  pushToken,
  counter: z.int().min(0),
});
export type PushNotifyRequest = z.infer<typeof PushNotifyRequest>;

export const PushNotifyResponse = z.object({ rejected: z.array(pushToken) });
export type PushNotifyResponse = z.infer<typeof PushNotifyResponse>;

// Served by the pusher, so it is outside `API_PREFIX` and `ENDPOINTS`.
export const PUSH_NOTIFY = {
  id: 'push.notify',
  method: 'POST',
  path: '/_moneta/push/v1/notify',
  auth: 'none',
  body: PushNotifyRequest,
  response: PushNotifyResponse,
} as const;
