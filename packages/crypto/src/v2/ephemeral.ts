import { AeadError, KEY_LENGTH, NONCE_LENGTH, open, seal } from './aead.js';
import { EncodingError, lp, pad, text, uint, unpad } from './encoding.js';
import { label } from './kdf.js';

// The caller picks the key (EK or HK of the current epoch) and owns the event schema.
export interface EphemeralContext {
  spaceId: string;
  epoch: number;
  fromDeviceId: string;
}

export interface SealedEphemeral {
  nonce: Uint8Array;
  ciphertext: Uint8Array;
}

export type EphemeralErrorCode = 'malformed' | 'bad_ciphertext' | 'bad_padding';

export class EphemeralError extends Error {
  override readonly name = 'EphemeralError';
  constructor(readonly code: EphemeralErrorCode) {
    super(`ephemeral event rejected: ${code}`);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PAD_BLOCK = 256;

function checkKey(key: Uint8Array): void {
  if (key.length !== KEY_LENGTH) throw new EphemeralError('malformed');
}

export function ephemeralAad(ctx: EphemeralContext): Uint8Array {
  if (!UUID.test(ctx.spaceId) || !UUID.test(ctx.fromDeviceId))
    throw new EphemeralError('malformed');
  if (!Number.isSafeInteger(ctx.epoch) || ctx.epoch < 0) throw new EphemeralError('malformed');
  return lp(
    label('moneta:ephemeral:v2'),
    text(ctx.spaceId),
    uint(ctx.epoch),
    text(ctx.fromDeviceId),
  );
}

export function sealEphemeral(
  key: Uint8Array,
  ctx: EphemeralContext,
  plaintext: Uint8Array,
): SealedEphemeral {
  const aad = ephemeralAad(ctx);
  checkKey(key);
  return seal(key, pad(plaintext, PAD_BLOCK), aad);
}

export function openEphemeral(
  key: Uint8Array,
  ctx: EphemeralContext,
  sealed: SealedEphemeral,
): Uint8Array {
  const aad = ephemeralAad(ctx);
  checkKey(key);
  if (sealed.nonce.length !== NONCE_LENGTH) throw new EphemeralError('malformed');
  let padded: Uint8Array;
  try {
    padded = open(key, sealed.nonce, sealed.ciphertext, aad);
  } catch (error) {
    if (error instanceof AeadError) throw new EphemeralError('bad_ciphertext');
    throw error;
  }
  try {
    return unpad(padded, PAD_BLOCK);
  } catch (error) {
    if (error instanceof EncodingError) throw new EphemeralError('bad_padding');
    throw error;
  }
}
