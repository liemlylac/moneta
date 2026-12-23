import { DeviceCert, SignedDeviceCert, SignedDeviceRevocation } from '@moneta/schema';
import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

export const Device = z.object({
  certificate: SignedDeviceCert,
  status: z.enum(['active', 'deactivated', 'revoked']),
  lastActiveAt: z.int().min(0).optional(),
});
export type Device = z.infer<typeof Device>;

const refusalId = z.string().min(1);

/** The 409 body of the cap refusal; `ErrorBody` strips its `details`. */
export const DeviceLimitError = z.object({
  error: z.object({
    code: z.literal('device_limit_reached'),
    message: z.string(),
    retryable: z.literal(false),
    details: z.object({
      refusalId,
      devices: z.array(Device.extend({ status: z.literal('active') })),
    }),
  }),
});
export type DeviceLimitError = z.infer<typeof DeviceLimitError>;

const params = z.strictObject({ deviceId: DeviceCert.shape.deviceId });
const empty = z.object({});
const post = { method: 'POST', role: 'generic', auth: 'dpop', response: empty } as const;

export const DEVICES_ENDPOINTS = [
  defineEndpoint({
    id: 'devices.list',
    method: 'GET',
    path: '/devices',
    role: 'generic',
    auth: 'dpop',
    response: z.object({ devices: z.array(Device) }),
  }),
  defineEndpoint({
    ...post,
    id: 'devices.register',
    path: '/devices',
    body: z.strictObject({ certificate: SignedDeviceCert }),
  }),
  defineEndpoint({
    ...post,
    id: 'devices.deactivate',
    path: '/devices/{deviceId}/deactivate',
    params,
    body: z.strictObject({ refusalId }),
  }),
  defineEndpoint({
    ...post,
    id: 'devices.revoke',
    path: '/devices/{deviceId}/revoke',
    params,
    body: z.strictObject({ revocation: SignedDeviceRevocation }),
  }),
];
