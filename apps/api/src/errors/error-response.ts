export interface ErrorResponse {
  status: number;
  body: { error: { code: string; message: string; retryable: boolean } };
}

type ErrorEntry = [code: string, message: string, retryable: boolean];

const MALFORMED: ErrorEntry = ['malformed_request', 'Malformed request', false];
const INTERNAL: ErrorEntry = ['internal_error', 'Internal server error', true];

const BY_STATUS = new Map<number, ErrorEntry>([
  [400, MALFORMED],
  [401, ['unauthorized', 'Authentication required', false]],
  [403, ['forbidden', 'Not allowed', false]],
  [404, ['not_found', 'Resource not found', false]],
  [409, ['conflict', 'Request conflicts with the current state', false]],
  [422, ['unknown_format', 'Format is not supported yet', true]],
  [429, ['rate_limited', 'Too many requests', true]],
  [503, ['disabled', 'Server is in maintenance', true]],
]);

export function errorResponse(status: number): ErrorResponse {
  const known = BY_STATUS.get(status);
  // Other client errors (413, 414, 415) keep their status; the table has no code of their own.
  const isClientError = status >= 400 && status < 500;
  const [code, message, retryable] = known ?? (isClientError ? MALFORMED : INTERNAL);
  return {
    status: known || isClientError ? status : 500,
    body: { error: { code, message, retryable } },
  };
}
