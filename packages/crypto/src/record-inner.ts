import { base64url, fromBase64url } from './dpop.js';
import { unpad } from './encoding.js';
import { MAX_VERSION, RecordError, type RecordInner } from './records.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const inRange = (n: number, min: number, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(n) && n >= min && n <= max;

function validJson(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number')
    return Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));
  if (Array.isArray(value)) return value.every(validJson);
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
    return Object.values(value).every(validJson);
  return false;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const validHash = (v: unknown) => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(v)) return false;
  const bytes = fromBase64url(v);
  return bytes?.length === 32 && base64url(bytes) === v;
};

const hasExactKeys = (o: Record<string, unknown>, keys: string[]) =>
  Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));

export function validInner(v: unknown): v is RecordInner {
  if (!isObject(v) || !hasExactKeys(v, ['payload', 'deleted', 'seen', 'keyringHead'])) return false;
  const { payload, deleted, seen, keyringHead } = v;
  const validSeen =
    isObject(seen) &&
    Object.entries(seen).every(
      ([id, n]) => UUID.test(id) && typeof n === 'number' && inRange(n, 1),
    );
  const validHead =
    keyringHead === null ||
    (isObject(keyringHead) &&
      hasExactKeys(keyringHead, ['recordId', 'version', 'hash']) &&
      typeof keyringHead.recordId === 'string' &&
      UUID.test(keyringHead.recordId) &&
      typeof keyringHead.version === 'number' &&
      inRange(keyringHead.version, 1, MAX_VERSION) &&
      validHash(keyringHead.hash));
  return (
    payload !== undefined &&
    validJson(payload) &&
    typeof deleted === 'boolean' &&
    (payload === null) === deleted &&
    validSeen &&
    validHead
  );
}

export function parseInner(plaintext: Uint8Array): RecordInner {
  let inner: unknown;
  try {
    inner = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(unpad(plaintext)));
  } catch {
    throw new RecordError('bad_payload');
  }
  if (!validInner(inner)) throw new RecordError('bad_payload');
  return inner;
}
