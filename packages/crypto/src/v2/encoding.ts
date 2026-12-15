import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export class EncodingError extends Error {
  override readonly name = 'EncodingError';
}

const U32_MAX = 0xffff_ffff;
const U64_MAX = (1n << 64n) - 1n;

export function u32be(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > U32_MAX) throw new EncodingError('not a u32');
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, false);
  return out;
}

export function uint(n: number | bigint): Uint8Array {
  if (typeof n === 'number' && !Number.isSafeInteger(n))
    throw new EncodingError('not a safe integer');
  const value = BigInt(n);
  if (value < 0n || value > U64_MAX) throw new EncodingError('not a u64');
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, value, false);
  return out;
}

export function text(s: string): Uint8Array {
  return utf8ToBytes(s);
}

export function lp(...fields: Uint8Array[]): Uint8Array {
  return concatBytes(...fields.flatMap((field) => [u32be(field.length), field]));
}

export function optional(value: Uint8Array | undefined): Uint8Array {
  return value === undefined ? Uint8Array.of(0x00) : concatBytes(Uint8Array.of(0x01), value);
}

export function list(items: Uint8Array[]): Uint8Array {
  return concatBytes(u32be(items.length), lp(...items));
}

export function pad(message: Uint8Array, block = 256): Uint8Array {
  const length = (Math.floor(message.length / block) + 1) * block;
  const out = new Uint8Array(length);
  out.set(message);
  out[message.length] = 0x80;
  return out;
}

export function unpad(padded: Uint8Array, block = 256): Uint8Array {
  if (padded.length === 0 || padded.length % block !== 0)
    throw new EncodingError('bad padding length');
  let i = padded.length - 1;
  while (i >= 0 && padded[i] === 0x00) i--;
  if (i < 0 || padded[i] !== 0x80 || padded.length - i > block)
    throw new EncodingError('bad padding');
  return padded.slice(0, i);
}
