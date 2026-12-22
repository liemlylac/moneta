import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import { ConfigError } from '../config/errors.js';

export const LOG_MESSAGES = Object.freeze([
  'boot.started',
  'boot.failed',
  'boot.stopped',
  'framework.event',
  'process.uncaught',
  'request.failed',
  'storage.unavailable',
] as const);

export type LogMessage = (typeof LOG_MESSAGES)[number];

const errorClasses = [
  [ConfigError.prototype, 'ConfigError'],
  [HttpException.prototype, 'HttpException'],
  [TypeError.prototype, 'TypeError'],
  [RangeError.prototype, 'RangeError'],
  [SyntaxError.prototype, 'SyntaxError'],
  [ReferenceError.prototype, 'ReferenceError'],
  [AggregateError.prototype, 'AggregateError'],
] as const;

const errorCode = z.enum([
  'EACCES',
  'EADDRINUSE',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOENT',
  'ETIMEDOUT',
]);

export function describeError(error: unknown) {
  const prototype: unknown = error instanceof Error ? Object.getPrototypeOf(error) : undefined;
  const errorClass = errorClasses.find(([known]) => known === prototype)?.[1] ?? 'Error';
  const code: unknown =
    error instanceof Error ? Object.getOwnPropertyDescriptor(error, 'code')?.value : undefined;
  return { errorClass, code: errorCode.safeParse(code).data ?? 'unknown' };
}
