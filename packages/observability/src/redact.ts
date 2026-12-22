/**
 * Leak barrier for logs and crash reports.
 *
 * INVARIANT #3 in AGENTS.md: logs may only contain the identifiers and operational fields in
 * `SAFE_LOG_FIELDS`. No keys, no ciphertext, no plaintext, no user data.
 *
 * There are TWO modes, for two different jobs — do not mix them up:
 *
 * - `redactContext()` — **allowlist**. For logs we write ourselves. Keeps exactly the
 *   fields above and drops everything else. This is the default path, and the only one
 *   that is genuinely safe.
 *
 * - `scrubEvent()` / `scrubValue()` — **denylist**. For third-party SDK events (Sentry),
 *   where we do not control the shape and still need the stack trace.
 *   A denylist is best-effort: it blocks anything with a suspicious name, but it CANNOT
 *   guarantee full coverage. That is why every app log must go through `safeLog()`,
 *   not `console.*`.
 */

/** Exactly the list in INVARIANT #3. Widening this list widens the invariant. */
export const SAFE_LOG_FIELDS = [
  'record_id',
  'space_id',
  'seq',
  'epoch',
  'device_id',
  'author_device_id',
  'timestamp',
  'method',
  'route',
  'status',
  'duration_ms',
  'purpose',
  'reason',
] as const;

export type SafeLogField = (typeof SAFE_LOG_FIELDS)[number];

/** The only valid log context. TypeScript rejects unknown fields at compile time. */
export type SafeLogContext = Partial<Record<SafeLogField, string | number>>;

export const REDACTED = '[redacted]';

const MAX_DEPTH = 6;
const MAX_ARRAY_ITEMS = 50;
const MAX_STRING_LENGTH = 512;
/** Below this length, a base64/hex string is unlikely to be a key or a ciphertext. */
const BLOB_MIN_LENGTH = 64;

const HTTP_METHODS: ReadonlySet<unknown> = new Set([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
  'CONNECT',
  'TRACE',
]);
// One leading slash and template characters only: no scheme, authority, query or free text.
const ROUTE = /^\/(?!\/)[A-Za-z0-9_.~:*{}/-]*$/;
const MAX_ROUTE_LENGTH = 256;
const CODE = /^[a-z][a-z0-9_.]{0,63}$/;

function isCode(value: unknown): boolean {
  // The shape alone would admit a 64-character hex token.
  return typeof value === 'string' && CODE.test(value) && scrubString(value) === value;
}

/** Value rules of the operational fields; a value that fails is never logged. */
export const SAFE_LOG_VALUE_RULES = Object.freeze({
  method: (value: unknown): boolean => HTTP_METHODS.has(value),
  // Scrubbed per segment: a long static template would otherwise look like one base64 blob.
  route: (value: unknown): boolean =>
    typeof value === 'string' &&
    value.length <= MAX_ROUTE_LENGTH &&
    ROUTE.test(value) &&
    value.split('/').every((segment) => scrubString(segment) === segment),
  status: (value: unknown): boolean =>
    typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599,
  duration_ms: (value: unknown): boolean =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0,
  purpose: isCode,
  reason: isCode,
} satisfies Partial<Record<SafeLogField, (value: unknown) => boolean>>);

/** `walletKey`, `wallet_key` and `WALLETKEY` must all compare equal. */
function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const SAFE_KEYS: ReadonlySet<string> = new Set(SAFE_LOG_FIELDS.map(normalizeKey));
const RULES_BY_KEY: ReadonlyMap<string, (value: unknown) => boolean> = new Map(
  Object.entries(SAFE_LOG_VALUE_RULES).map(([field, rule]) => [normalizeKey(field), rule]),
);

/** Short field names that must match exactly — as substrings they would hit everything. */
const DENY_EXACT_KEYS: ReadonlySet<string> = new Set(['sk', 'pk', 'mk', 'kek', 'dek', 'iv']);

/**
 * Matched as substrings after normalizing. Better to over-block than to leak:
 * a wrongly hidden field only makes debugging harder, a logged key loses all of a user's data.
 */
const DENY_KEY_SUBSTRINGS: readonly string[] = [
  // key material
  'key',
  'secret',
  'seed',
  'entropy',
  'mnemonic',
  'recovery',
  'salt',
  'wrapped',
  'sealed',
  // authentication
  'password',
  'passphrase',
  'pwd',
  'token',
  'credential',
  'auth',
  'cookie',
  'session',
  'jwt',
  'bearer',
  'signature',
  // encryption material
  'ciphertext',
  'cipher',
  'plaintext',
  'nonce',
  'payload',
  'blob',
  // financial data — INVARIANT #1 lists exactly the columns banned on the server,
  // and those are precisely the things that must never show up in a log either
  'amount',
  'balance',
  'currency',
  'note',
  'merchant',
  'category',
  'occurredat',
  'fxrate',
  'email',
];

function isDeniedKey(key: string): boolean {
  const normalized = normalizeKey(key);
  if (SAFE_KEYS.has(normalized)) return false;
  if (DENY_EXACT_KEYS.has(normalized)) return true;
  return DENY_KEY_SUBSTRINGS.some((needle) => normalized.includes(needle));
}

const BASE64ISH = /^[A-Za-z0-9+/\-_]+={0,2}$/;
const HEX = /^[0-9a-fA-F]+$/;

/** Header `Authorization: Bearer …`. Only `bearer`/`basic` are followed by whitespace. */
const BEARER = /\b(?:bearer|basic)\s+[\w\-._~+/]+=*/gi;

/**
 * `token=…`, `password: …`, `api_key=…`.
 * The `=` or `:` is required — matching a bare `token` followed by whitespace would
 * wrongly redact ordinary log lines like "token was rejected".
 */
const SECRET_ASSIGNMENT =
  /\b(?:token|secret|password|passphrase|api[_-]?key|authorization|auth[_-]?key)\s*[=:]\s*"?[\w\-._~+/]+=*"?/gi;

/**
 * A blob EMBEDDED in a longer string — `` `push failed: ${ciphertext}` ``.
 * Checking the whole string is not enough: logs almost always carry a descriptive prefix.
 * A run of 64+ base64/hex characters with no whitespace is not prose.
 */
const EMBEDDED_BLOB = new RegExp(`[A-Za-z0-9+/\\-_]{${String(BLOB_MIN_LENGTH)},}={0,2}`, 'g');

/** 12+ lowercase words of 3–8 characters, single-space separated — the shape of BIP39. */
const MNEMONIC_RUN = /\b(?:[a-z]{3,8} ){11,}[a-z]{3,8}\b/g;

/** Ciphertext, keys and JWTs all look like this when they stand alone. */
function looksLikeBlob(value: string): boolean {
  if (value.length < BLOB_MIN_LENGTH) return false;
  return BASE64ISH.test(value) || HEX.test(value);
}

/**
 * The recovery code is the most valuable secret in the system — losing it loses the account.
 * Detect it by shape so the logging layer does not have to load the BIP39 wordlist.
 *
 * The "all words distinct" condition avoids false positives on English prose:
 * "the user has been logged out after the token expired" is also a run of lowercase
 * 3–8 character words, but it repeats words, while 12 BIP39 words are almost always distinct.
 */
function isMnemonicRun(run: string): boolean {
  const words = run.split(' ');
  return new Set(words).size === words.length;
}

export function scrubString(value: string): string {
  if (looksLikeBlob(value)) return `[redacted:blob:${String(value.length)}]`;

  const scrubbed = value
    .replace(MNEMONIC_RUN, (run) => (isMnemonicRun(run) ? '[redacted:mnemonic]' : run))
    .replace(EMBEDDED_BLOB, '[redacted:blob]')
    .replace(BEARER, '[redacted:token]')
    .replace(SECRET_ASSIGNMENT, '[redacted:token]');

  if (scrubbed.length > MAX_STRING_LENGTH) {
    return `${scrubbed.slice(0, MAX_STRING_LENGTH)}…[truncated]`;
  }
  return scrubbed;
}

function isTypedArray(value: object): value is ArrayBufferView {
  return ArrayBuffer.isView(value);
}

function scrubError(error: Error, depth: number, seen: WeakSet<object>): Record<string, unknown> {
  return {
    name: error.name,
    message: scrubString(error.message),
    // The stack is kept as-is: it is filenames and line numbers, not variable values.
    ...(error.stack === undefined ? {} : { stack: error.stack }),
    ...(error.cause === undefined ? {} : { cause: scrubValue(error.cause, depth + 1, seen) }),
  };
}

/**
 * Clean an arbitrary value using the denylist. For data whose shape we do not control.
 * Guards against infinite recursion and against oversized objects.
 */
export function scrubValue(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (value === null || value === undefined) return value;

  switch (typeof value) {
    case 'string':
      return scrubString(value);
    case 'number':
    case 'boolean':
      return value;
    // A large integer in this system is almost always money (INVARIANT #6).
    case 'bigint':
      return REDACTED;
    case 'function':
      return '[function]';
    case 'symbol':
      return '[symbol]';
    default:
      break;
  }

  if (depth >= MAX_DEPTH) return '[depth-limit]';

  // The switch above ruled out every primitive, so what is left must be an object.
  const object = value;
  if (seen.has(object)) return '[circular]';
  seen.add(object);

  // Key material is always a Uint8Array in this repo — never print the contents.
  if (isTypedArray(object)) return `[bytes:${String(object.byteLength)}]`;
  if (object instanceof ArrayBuffer) return `[bytes:${String(object.byteLength)}]`;
  if (object instanceof Date) return object.toISOString();
  if (object instanceof RegExp) return object.source;
  if (object instanceof Error) return scrubError(object, depth, seen);
  if (object instanceof Map) return `[Map:${String(object.size)}]`;
  if (object instanceof Set) return `[Set:${String(object.size)}]`;

  if (Array.isArray(object)) {
    const items = object.slice(0, MAX_ARRAY_ITEMS).map((item) => scrubValue(item, depth + 1, seen));
    if (object.length > MAX_ARRAY_ITEMS) {
      items.push(`[+${String(object.length - MAX_ARRAY_ITEMS)} more]`);
    }
    return items;
  }

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(object)) {
    result[key] = isDeniedKey(key) ? REDACTED : scrubValue(entry, depth + 1, seen);
  }
  return result;
}

/**
 * Allowlist: only the fields of INVARIANT #3 get through. Every other field, and an
 * operational field with an invalid value, is dropped silently. This is the function app logging must use.
 */
export function redactContext(context: Readonly<Record<string, unknown>>): SafeLogContext {
  const safe: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(context)) {
    const normalized = normalizeKey(key);
    if (!SAFE_KEYS.has(normalized)) continue;
    const rule = RULES_BY_KEY.get(normalized);
    if (rule) {
      if (rule(value)) safe[key] = value as string | number;
    } else if (typeof value === 'number') {
      safe[key] = value;
    } else if (typeof value === 'string') {
      safe[key] = scrubString(value);
    }
  }
  return safe;
}
