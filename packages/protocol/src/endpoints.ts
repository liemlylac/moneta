import { AUTH_ENDPOINTS, SSO_ENDPOINTS } from './auth.js';
import { CONTACTS_ENDPOINTS } from './contacts.js';
import { DEVICES_ENDPOINTS } from './devices.js';
import type { Endpoint } from './endpoint.js';
import { KEYS_ENDPOINTS } from './keys.js';
import { MEDIA_ENDPOINTS } from './media.js';
import { PUSHERS_ENDPOINTS } from './pushers.js';
import { REALTIME_ENDPOINTS } from './realtime.js';
import { SPACES_ENDPOINTS } from './spaces.js';
import { MESSAGES_ENDPOINTS, SYNC_ENDPOINTS } from './sync.js';
import { USERS_ENDPOINTS } from './users.js';

export const ENDPOINTS: readonly Endpoint[] = [
  ...SYNC_ENDPOINTS,
  ...MESSAGES_ENDPOINTS,
  ...AUTH_ENDPOINTS,
  ...SSO_ENDPOINTS,
  ...DEVICES_ENDPOINTS,
  ...KEYS_ENDPOINTS,
  ...USERS_ENDPOINTS,
  ...CONTACTS_ENDPOINTS,
  ...SPACES_ENDPOINTS,
  ...MEDIA_ENDPOINTS,
  ...PUSHERS_ENDPOINTS,
  ...REALTIME_ENDPOINTS,
];
