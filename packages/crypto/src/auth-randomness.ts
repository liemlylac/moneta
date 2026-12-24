import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { base64url } from './dpop.js';
import { text } from './encoding.js';

const PKCE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const MAX_MNEMONIC_WORDS = 24;

export class AuthRandomnessError extends Error {
  override readonly name = 'AuthRandomnessError';
}

export interface PkcePair {
  verifier: string;
  challenge: string;
}

export function pkceChallenge(verifier: string): string {
  if (!PKCE_VERIFIER.test(verifier)) throw new AuthRandomnessError('not a PKCE code verifier');
  return base64url(sha256(text(verifier)));
}

export function createPkcePair(): PkcePair {
  const verifier = base64url(randomBytes(32));
  return { verifier, challenge: pkceChallenge(verifier) };
}

export function generateSsoRandom(): Uint8Array {
  return randomBytes(32);
}

// Rejection sampling: a plain modulo would favour the low values.
function randomBelow(bound: number): number {
  const limit = 256 - (256 % bound);
  for (;;) {
    const [byte = 0] = randomBytes(1);
    if (byte < limit) return byte % bound;
  }
}

export function recoveryConfirmationIndexes(wordCount: number): [number, number] {
  if (!Number.isInteger(wordCount) || wordCount < 2 || wordCount > MAX_MNEMONIC_WORDS)
    throw new AuthRandomnessError('word count must be an integer from 2 to 24');
  const first = randomBelow(wordCount);
  const drawn = randomBelow(wordCount - 1);
  const second = drawn < first ? drawn : drawn + 1;
  return first < second ? [first, second] : [second, first];
}
