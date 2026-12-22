import type { Endpoint } from './endpoint.js';
import { MESSAGES_ENDPOINTS, SYNC_ENDPOINTS } from './sync.js';

export const ENDPOINTS: readonly Endpoint[] = [...SYNC_ENDPOINTS, ...MESSAGES_ENDPOINTS];
