import { expect, it } from 'vitest';
import { ErrorBody, ErrorCode, ERRORS } from '../src/index.js';

const error = { code: 'conflict', message: 'clash', retryable: false };

it('lists the generic codes with status and retryable', () => {
  const table = Object.entries(ERRORS).map(([c, e]) => [c, e.status, e.retryable].join(' '));
  expect(table).toEqual([
    'malformed_request 400 false',
    'unauthorized 401 false',
    'forbidden 403 false',
    'not_found 404 false',
    'conflict 409 false',
    'unknown_format 422 true',
    'rate_limited 429 true',
    'disabled 503 true',
  ]);
});

it('parses an open error body with a snake_case code', () => {
  const body = { error: { ...error, code: 'added_later', hint: 1 }, extra: 1 };
  expect(ErrorBody.parse(body)).toEqual({ error: { ...error, code: 'added_later' } });
  for (const code of ['', 'Conflict', 'not-found', 'a__b', '_a'])
    expect(ErrorCode.safeParse(code).success).toBe(false);
  for (const bad of [{ code: 'X' }, { message: 1 }, { retryable: 'no' }, { retryable: undefined }])
    expect(ErrorBody.safeParse({ error: { ...error, ...bad } }).success).toBe(false);
});
