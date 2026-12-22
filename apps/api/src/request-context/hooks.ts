import { uuidv7 } from '@moneta/schema';
import type { FastifyRequest, onRequestHookHandler } from 'fastify';
import type { ServerConfig } from '../config/sections/server.js';
import { errorResponse } from '../errors/error-response.js';
import { DISCOVERY_PATH, HEALTH_PATH } from '../roles/unversioned.js';

export const REQUEST_ID_RESPONSE_HEADER = 'x-request-id';
const WELL_FORMED = /^[\x20-\x7e]{1,64}$/;
const ids = new WeakMap<FastifyRequest['raw'], string>();

/** For the response and the handlers only: INVARIANT #3 has no log field for it. */
export function getRequestId(request: FastifyRequest): string {
  const id = ids.get(request.raw);
  if (id === undefined) throw new Error('RequestContextModule is not loaded');
  return id;
}

export function createRequestIdHook(headerName: string | null): onRequestHookHandler {
  const incoming = headerName?.toLowerCase();
  return (request, reply, done) => {
    const given = incoming === undefined ? undefined : request.headers[incoming];
    const id = typeof given === 'string' && WELL_FORMED.test(given) ? given : uuidv7();
    ids.set(request.raw, id);
    reply.header(REQUEST_ID_RESPONSE_HEADER, id);
    done();
  };
}

export const MAINTENANCE_EXEMPT: readonly string[] = Object.freeze([HEALTH_PATH, DISCOVERY_PATH]);
export const MAINTENANCE_RETRY_AFTER_SECONDS = 300;

export function createMaintenanceGuard({
  disabled,
  disabled_message: message,
}: Pick<ServerConfig, 'disabled' | 'disabled_message'>): onRequestHookHandler {
  return (request, reply, done) => {
    // The matched route, not the URL, so that no spelling of a path slips through.
    const route = request.routeOptions.url;
    if (!disabled || (route !== undefined && MAINTENANCE_EXEMPT.includes(route))) {
      done();
      return;
    }
    const { status, body } = errorResponse(503);
    void reply
      .code(status)
      .header('retry-after', MAINTENANCE_RETRY_AFTER_SECONDS)
      .send({ error: { ...body.error, message } });
  };
}
