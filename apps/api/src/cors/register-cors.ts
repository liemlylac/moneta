import cors from '@fastify/cors';
import type { FastifyInstance } from 'fastify';
import type { CorsConfig } from '../config/sections/tasks.js';

export const CORS_METHODS: readonly string[] = Object.freeze([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'DELETE',
]);
export const CORS_REQUEST_HEADERS: readonly string[] = Object.freeze([
  'Authorization',
  'DPoP',
  'Content-Type',
]);
export const CORS_EXPOSED_HEADERS: readonly string[] = Object.freeze(['DPoP-Nonce', 'Retry-After']);

export function registerCors(fastify: FastifyInstance, { allowed_origins }: CorsConfig): void {
  // The plugin would still answer preflights and add Vary with nothing listed.
  if (allowed_origins.length === 0) return;
  void fastify.register(cors, {
    origin: (origin, done) => {
      done(null, origin !== undefined && allowed_origins.includes(origin));
    },
    methods: [...CORS_METHODS],
    allowedHeaders: [...CORS_REQUEST_HEADERS],
    exposedHeaders: [...CORS_EXPOSED_HEADERS],
  });
}
