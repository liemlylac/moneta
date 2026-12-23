import { AUTH_ENDPOINTS, SSO_ENDPOINTS } from './auth.js';
import { DEVICES_ENDPOINTS } from './devices.js';
import type { Endpoint } from './endpoint.js';
import { KEYS_ENDPOINTS } from './keys.js';
import { MESSAGES_ENDPOINTS, SYNC_ENDPOINTS } from './sync.js';

export const ENDPOINTS: readonly Endpoint[] = [
  ...SYNC_ENDPOINTS,
  ...MESSAGES_ENDPOINTS,
  ...AUTH_ENDPOINTS,
  ...SSO_ENDPOINTS,
  ...DEVICES_ENDPOINTS,
  ...KEYS_ENDPOINTS,
];
