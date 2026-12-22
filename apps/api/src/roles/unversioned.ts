import { HEALTH_PATH } from '../health/health.controller.js';

export { HEALTH_PATH };
export const DISCOVERY_PATH = '/.well-known/moneta/server';
export const ROOT_PATH = '/';

export const UNVERSIONED_ROUTES: readonly string[] = Object.freeze([
  HEALTH_PATH,
  DISCOVERY_PATH,
  ROOT_PATH,
]);
