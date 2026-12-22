import { describe, expect, it } from 'vitest';
import {
  REDACTED,
  SAFE_LOG_FIELDS,
  SAFE_LOG_VALUE_RULES,
  redactContext,
  scrubBreadcrumb,
  scrubEvent,
  scrubString,
  scrubValue,
  type SentryEventLike,
} from '../src/index.js';

/** Shaped exactly like a real base64 ciphertext: 96 characters. */
const CIPHERTEXT_B64 =
  'q83vZ2ZlcmFuZG9tY2lwaGVydGV4dGJsb2JiYXNlNjRsb29raW5nc3RyaW5nZm9ydGVzdGluZ3JlZGFjdGlvbnBhZGRlZDEyMw==';
const MNEMONIC =
  'abandon ability able about above absent absorb abstract absurd abuse access accident';

describe('redactContext — the INVARIANT #3 allowlist', () => {
  it('keeps exactly the permitted fields', () => {
    const out = redactContext({
      record_id: '01927000-0000-7000-8000-00000000000a',
      space_id: '01927000-0000-7000-8000-000000000002',
      seq: 42,
      epoch: 3,
      device_id: '01927000-0000-7000-8000-0000000000ff',
      author_device_id: '01927000-0000-7000-8000-0000000000fe',
      timestamp: 1_754_870_400,
      method: 'POST',
      route: '/moneta/v1/spaces/:space_id/records',
      status: 201,
      duration_ms: 1.5,
      purpose: 'pusher',
      reason: 'host_not_allowed',
    });

    expect([...SAFE_LOG_FIELDS].sort()).toEqual(
      [
        'author_device_id',
        'device_id',
        'epoch',
        'record_id',
        'seq',
        'space_id',
        'timestamp',
        'method',
        'route',
        'status',
        'duration_ms',
        'purpose',
        'reason',
      ].sort(),
    );
    expect(Object.keys(out).sort()).toEqual([...SAFE_LOG_FIELDS].sort());
    expect(out.seq).toBe(42);
    expect(out.epoch).toBe(3);
  });

  it('drops retired fields like any unknown context key', () => {
    expect(
      redactContext({ wallet_id: 'w1', walletId: 'w2', key_version: 2, keyVersion: 3 }),
    ).toEqual({});
  });

  it('keeps the v2 fields in camelCase and scrubs a blob smuggled into one of them', () => {
    const out = redactContext({
      spaceId: 's1',
      authorDeviceId: 'd2',
      epoch: 1,
      space_id: CIPHERTEXT_B64,
      space_key: 'x',
    });
    expect(out).toEqual({
      spaceId: 's1',
      authorDeviceId: 'd2',
      epoch: 1,
      space_id: `[redacted:blob:${String(CIPHERTEXT_B64.length)}]`,
    });
  });

  it('drops every field outside the list, even harmless-sounding ones', () => {
    const out = redactContext({
      space_id: 's1',
      amount: 125_000,
      note: 'cà phê',
      walletKey: new Uint8Array(32),
      ciphertext: CIPHERTEXT_B64,
      user_email: 'gray@takai.ltd',
      // not a permitted field → dropped, harmless as it is
      http_status: 500,
    });

    expect(out).toEqual({ space_id: 's1' });
  });

  it('accepts camelCase too, since TypeScript and the DB name things differently', () => {
    const out = redactContext({ spaceId: 's1', recordId: 'r1', epoch: 1 });
    expect(out).toEqual({ spaceId: 's1', recordId: 'r1', epoch: 1 });
  });
});

describe('operational fields — names are not enough, values are checked', () => {
  const accepted = {
    method: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'CONNECT', 'TRACE'],
    route: [
      '/',
      '/_moneta/health',
      '/.well-known/moneta',
      '/v1/spaces/{space_id}/files/*',
      '/moneta/v1/authentication/registration/escrow/verification/completion',
      `/${'a-'.repeat(20)}/${'b-'.repeat(20)}`,
    ],
    status: [100, 204, 599],
    duration_ms: [0, 0.25, 90_000],
    purpose: ['pusher', 'federation', 'sso'],
    reason: ['disabled', 'push.host_2', 'a.'.repeat(32)],
  };
  const rejected = {
    method: ['get', 'BREW', 'GET /x', '', 1, undefined],
    route: [
      '/sync?since=1',
      '/sync#part',
      'https://push.example.com/notify',
      '//push.example.com/notify',
      'sync',
      '/users/a@example.com',
      '/a%3Fb',
      'the request failed',
      '/the request failed',
      `/files/${'a'.repeat(64)}`,
      `/${'a/'.repeat(128)}`,
      '',
      7,
    ],
    status: [99, 600, 200.5, Number.NaN, '200'],
    duration_ms: [-1, Number.NaN, Number.POSITIVE_INFINITY, '5'],
    purpose: ['Pusher', 'push-delivery', 'two words', '', 5],
    reason: [
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig',
      'connection refused by host',
      'ECONNREFUSED',
      '1st',
      '_x',
      `a${'0'.repeat(63)}`,
      'a.'.repeat(33),
      null,
    ],
  };
  const fields = Object.keys(accepted) as (keyof typeof accepted)[];

  it('has a rule for exactly the six operational fields', () => {
    expect(Object.keys(SAFE_LOG_VALUE_RULES)).toEqual(fields);
    expect(Object.isFrozen(SAFE_LOG_VALUE_RULES)).toBe(true);
  });

  it.each(fields)('keeps valid %s values', (field) => {
    for (const value of accepted[field]) {
      expect(SAFE_LOG_VALUE_RULES[field](value)).toBe(true);
      expect(redactContext({ [field]: value })).toEqual({ [field]: value });
    }
  });

  it.each(fields)('drops invalid %s values', (field) => {
    for (const value of rejected[field]) {
      expect(SAFE_LOG_VALUE_RULES[field](value)).toBe(false);
      expect(redactContext({ [field]: value, seq: 1 })).toEqual({ seq: 1 });
    }
  });

  it('applies the rule to every spelling of a name', () => {
    expect(redactContext({ durationMs: 3, ROUTE: '/sync' })).toEqual({
      durationMs: 3,
      ROUTE: '/sync',
    });
    expect(redactContext({ durationMs: -3, ROUTE: '/sync?x=1' })).toEqual({});
  });

  it('still drops names outside the list', () => {
    const names = ['password', 'token', 'amount', 'url', 'host', 'body'];
    expect(redactContext(Object.fromEntries(names.map((name) => [name, 'x'])))).toEqual({});
  });
});

describe('scrubValue — denylist for data whose shape we do not control', () => {
  it('redacts by field name, in every case and underscore variant', () => {
    const out = scrubValue({
      walletKey: 'whatever this is',
      wallet_key: 'whatever this is',
      WALLETKEY: 'whatever this is',
      encPrivKey: 'x',
      kek: 'x',
      sk: 'x',
      authKey: 'x',
      password: 'x',
      recoveryCode: 'x',
      ciphertext: 'x',
      nonce: 'x',
      payload: { amount: 1 },
      salt: 'x',
    });

    for (const value of Object.values(out as Record<string, unknown>)) {
      expect(value).toBe(REDACTED);
    }
  });

  it('redacts the financial fields banned by INVARIANT #1', () => {
    const out = scrubValue({ amount: 125_000, note: 'cà phê', merchant: 'X', balance: 9 });
    expect(out).toEqual({
      amount: REDACTED,
      note: REDACTED,
      merchant: REDACTED,
      balance: REDACTED,
    });
  });

  it('preserves author_device_id despite the "auth" substring and keeps other permitted fields', () => {
    const out = scrubValue({ epoch: 2, space_id: 's1', seq: 7, author_device_id: 'd1' });
    expect(out).toEqual({ epoch: 2, space_id: 's1', seq: 7, author_device_id: 'd1' });
  });

  it('redacts key_version by the same substring rule as other keys', () => {
    expect(scrubValue({ key_version: 2, keyVersion: 3 })).toEqual({
      key_version: REDACTED,
      keyVersion: REDACTED,
    });
  });

  it('never prints Uint8Array contents — key material is always bytes', () => {
    expect(scrubValue(new Uint8Array(32))).toBe('[bytes:32]');
    expect(scrubValue(new ArrayBuffer(24))).toBe('[bytes:24]');
    // Under an innocent-looking field name, only the length survives.
    expect(scrubValue({ frames: [new Uint8Array(32)] })).toEqual({ frames: ['[bytes:32]'] });
    // A suspicious field name is redacted before recursion even reaches the bytes.
    expect(scrubValue({ blobs: [new Uint8Array(32)] })).toEqual({ blobs: REDACTED });
  });

  it('catches ciphertext leaking under an innocent field name', () => {
    // The field name "detail" is not in the denylist — caught by string-shape detection.
    const out = scrubValue({ detail: CIPHERTEXT_B64 }) as Record<string, string>;
    expect(out.detail).toBe(`[redacted:blob:${String(CIPHERTEXT_B64.length)}]`);
  });

  it('catches a BIP39 recovery code under any field name', () => {
    const out = scrubValue({ userInput: MNEMONIC }) as Record<string, string>;
    expect(out.userInput).toBe('[redacted:mnemonic]');
  });

  it('redacts bigint, because a large integer here is almost always money', () => {
    expect(scrubValue({ total: 125_000n })).toEqual({ total: REDACTED });
  });

  it('walks through nested objects and arrays', () => {
    const out = scrubValue({
      space_id: 's1',
      records: [{ record_id: 'r1', ciphertext: 'x', nested: { kek: 'x', seq: 1 } }],
    });
    expect(out).toEqual({
      space_id: 's1',
      records: [{ record_id: 'r1', ciphertext: REDACTED, nested: { kek: REDACTED, seq: 1 } }],
    });
  });

  it('does not hang on a circular reference', () => {
    const node: Record<string, unknown> = { space_id: 's1' };
    node.self = node;
    expect(scrubValue(node)).toEqual({ space_id: 's1', self: '[circular]' });
  });

  it('caps objects that are too deep and arrays that are too long instead of bloating the log', () => {
    const deep = { a: { b: { c: { d: { e: { f: { g: 'too deep' } } } } } } };
    expect(JSON.stringify(scrubValue(deep))).toContain('[depth-limit]');

    const long = Array.from({ length: 60 }, (_, index) => index);
    expect(scrubValue(long)).toHaveLength(51);
    expect((scrubValue(long) as unknown[])[50]).toBe('[+10 more]');
  });
});

describe('scrubString', () => {
  it('catches a blob embedded mid-message, not only when the blob is the whole string', () => {
    expect(scrubString(`push failed: ${CIPHERTEXT_B64}`)).toBe('push failed: [redacted:blob]');
  });

  it('catches a recovery code embedded in a sentence', () => {
    expect(scrubString(`user typed recovery code: ${MNEMONIC}.`)).toBe(
      'user typed recovery code: [redacted:mnemonic].',
    );
  });

  it('over-redacts rather than under-redacts when prose runs into the mnemonic', () => {
    // Nothing separates "recovery code" and "then pressed next" from the 12 words — they are
    // lowercase 3-8 character words too, so the greedy run swallows them. That is the safe
    // direction: an over-redacted word costs debugging detail, an under-redacted one costs
    // the user their account.
    expect(scrubString(`recovery code ${MNEMONIC} then pressed next`)).toBe('[redacted:mnemonic]');
  });

  it('does NOT falsely redact long English prose — it repeats words, a mnemonic does not', () => {
    const prose = 'the user has been logged out after the token was closed for good and the app';
    expect(scrubString(prose)).toBe(prose);
  });

  it('strips tokens from a message', () => {
    expect(scrubString('calling API with Bearer abc123def456ghi789')).toBe(
      'calling API with [redacted:token]',
    );
    expect(scrubString('query: token=abc123&spaceId=s1')).toBe(
      'query: [redacted:token]&spaceId=s1',
    );
  });

  it('does not falsely redact the word "token" in an ordinary sentence', () => {
    expect(scrubString('refresh token was rejected')).toBe('refresh token was rejected');
  });

  it('leaves an ordinary non-ASCII message untouched', () => {
    // Deliberately Vietnamese: the blob and mnemonic patterns are ASCII-only, and this is
    // what proves diacritics break those runs instead of tripping them.
    const message = 'không giải mã được record vì AAD lệch';
    expect(scrubString(message)).toBe(message);
  });

  it('truncates an over-long string', () => {
    const out = scrubString('a b '.repeat(400));
    expect(out.endsWith('…[truncated]')).toBe(true);
    expect(out.length).toBeLessThan(600);
  });
});

describe('scrubEvent — a realistic Sentry event', () => {
  const event: SentryEventLike = {
    message: `push failed: ${CIPHERTEXT_B64}`,
    exception: {
      values: [
        {
          type: 'DecryptionFailedError',
          value: `decryption failed for ${CIPHERTEXT_B64}`,
          stacktrace: {
            frames: [
              {
                filename: 'packages/crypto/src/records.ts',
                function: 'decryptRecord',
                lineno: 42,
                // Local variables: exactly where key material leaks out.
                vars: { walletKey: new Uint8Array(32), payload: { amount: 125_000 } },
              },
            ],
          },
        },
      ],
    },
    breadcrumbs: [
      { category: 'console', message: `record = ${CIPHERTEXT_B64}` },
      { category: 'http', message: 'POST /sync/batch', data: { space_id: 's1', seq: 7 } },
      { category: 'http', message: 'GET /sync', data: { authorization: 'Bearer x' } },
    ],
    request: {
      url: 'https://api.moneta.app/sync?spaceId=s1&token=secret-value',
      method: 'POST',
      data: { records: [{ ciphertext: CIPHERTEXT_B64 }] },
      headers: { authorization: 'Bearer abc', 'content-type': 'application/json' },
      cookies: 'session=abc',
      query_string: 'token=secret-value',
    },
    extra: { walletKey: new Uint8Array(32), seq: 7, note: 'cà phê' },
    contexts: { app: { app_version: '1.0.0' } },
    tags: { epoch: 2 },
    user: { id: 'u1', email: 'gray@takai.ltd', ip_address: '1.2.3.4', username: 'gray' },
  };

  const out = scrubEvent(event);
  const serialized = JSON.stringify(out);

  it('leaves no trace of the ciphertext anywhere in the event', () => {
    expect(serialized).not.toContain(CIPHERTEXT_B64);
    expect(serialized).not.toContain('cà phê');
    expect(serialized).not.toContain('secret-value');
    expect(serialized).not.toContain('Bearer abc');
  });

  it('drops stack frame locals but keeps the code location', () => {
    const frame = out.exception?.values?.[0]?.stacktrace?.frames?.[0];
    expect(frame?.vars).toBeUndefined();
    expect(frame?.filename).toBe('packages/crypto/src/records.ts');
    expect(frame?.lineno).toBe(42);
    expect(out.exception?.values?.[0]?.type).toBe('DecryptionFailedError');
  });

  it('drops console-category breadcrumbs entirely', () => {
    expect(out.breadcrumbs).toHaveLength(2);
    expect(out.breadcrumbs?.every((crumb) => crumb.category !== 'console')).toBe(true);
    expect(out.breadcrumbs?.[0]?.data).toEqual({ space_id: 's1', seq: 7 });
    expect(out.breadcrumbs?.[1]?.data).toEqual({ authorization: REDACTED });
  });

  it('drops the request body, headers and cookies; keeps the path so we know which endpoint failed', () => {
    expect(out.request?.data).toBeUndefined();
    expect(out.request?.headers).toBeUndefined();
    expect(out.request?.cookies).toBeUndefined();
    expect(out.request?.query_string).toBeUndefined();
    expect(out.request?.url).toBe(`https://api.moneta.app/sync?${REDACTED}`);
    expect(out.request?.method).toBe('POST');
  });

  it('keeps the user id only', () => {
    expect(out.user).toEqual({ id: 'u1' });
  });

  it('keeps the metadata that is still useful for debugging', () => {
    expect(out.tags).toEqual({ epoch: 2 });
    expect(out.contexts).toEqual({ app: { app_version: '1.0.0' } });
    expect(out.extra).toEqual({ walletKey: REDACTED, seq: 7, note: REDACTED });
  });

  it('does not mutate the original event', () => {
    expect(event.user?.email).toBe('gray@takai.ltd');
    expect(event.breadcrumbs).toHaveLength(3);
  });
});

describe('scrubBreadcrumb', () => {
  it('returns null for console so Sentry drops the breadcrumb', () => {
    expect(scrubBreadcrumb({ category: 'console', message: 'x' })).toBeNull();
  });
});
