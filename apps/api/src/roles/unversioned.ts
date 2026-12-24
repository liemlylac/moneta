import { DISCOVERY_PATH } from '@moneta/protocol';
import { HEALTH_PATH } from '../health/health.controller.js';

export { DISCOVERY_PATH, HEALTH_PATH };
export const ROOT_PATH = '/';

export const UNVERSIONED_ROUTES: readonly string[] = Object.freeze([
  HEALTH_PATH,
  DISCOVERY_PATH,
  ROOT_PATH,
]);
