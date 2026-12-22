import { z } from 'zod';

export const ERRORS = {
  malformed_request: { status: 400, retryable: false },
  unauthorized: { status: 401, retryable: false },
  forbidden: { status: 403, retryable: false },
  not_found: { status: 404, retryable: false },
  conflict: { status: 409, retryable: false },
  unknown_format: { status: 422, retryable: true },
  rate_limited: { status: 429, retryable: true },
  disabled: { status: 503, retryable: true },
} as const;

export type GenericErrorCode = keyof typeof ERRORS;

// Endpoints add codes, so any snake_case string parses.
export const ErrorCode = z.string().regex(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/);

export const ErrorBody = z.object({
  error: z.object({ code: ErrorCode, message: z.string(), retryable: z.boolean() }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;
