import { z } from 'zod';

export function toBase64url(bytes: Uint8Array): string {
  const binary = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Canonical form only: the text must be exactly what toBase64url gives for the decoded bytes.
export function fromBase64url(text: string): Uint8Array | undefined {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return undefined;
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  return toBase64url(bytes) === text ? bytes : undefined;
}

export const base64urlBytesMatching = (valid: (length: number) => boolean, expected: string) =>
  z.string().refine((text) => {
    const bytes = fromBase64url(text);
    return bytes !== undefined && valid(bytes.length);
  }, `expected canonical base64url of ${expected}`);

export const base64urlBytes = (length?: number) =>
  length === undefined
    ? base64urlBytesMatching((n) => n >= 1, 'at least 1 byte')
    : base64urlBytesMatching((n) => n === length, `${String(length)} bytes`);
