import { concatBytes } from '@noble/hashes/utils.js';
import { AeadError, NONCE_LENGTH, open, seal } from './aead.js';
import { list, lp, text, uint } from './encoding.js';
import { label } from './kdf.js';

export const PICKLE_VERSION = 0x02;
const BUNDLE_LENGTH = 65;

export interface PickledSpaceKey {
  spaceId: string;
  epoch: number;
  bundle: Uint8Array;
}

export interface PickledKeys {
  umkSecret: Uint8Array;
  uekSecret: Uint8Array;
  spaceKeys: PickledSpaceKey[];
}

export interface PickleOwner {
  userId: string;
  serverName: string;
  deviceId: string;
}

export class PickleError extends Error {
  override readonly name = 'PickleError';
}

function aad({ userId, serverName, deviceId }: PickleOwner): Uint8Array {
  return lp(label('moneta:pickle:v2'), text(userId), text(serverName), text(deviceId));
}

function encodeKeys({ umkSecret, uekSecret, spaceKeys }: PickledKeys): Uint8Array {
  const items = spaceKeys.map((k) => lp(text(k.spaceId), uint(k.epoch), k.bundle));
  return lp(umkSecret, uekSecret, list(items));
}

class Reader {
  #offset = 0;
  constructor(private readonly bytes: Uint8Array) {}

  u32(): number {
    if (this.#offset + 4 > this.bytes.length) throw new PickleError('truncated pickle');
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.#offset, 4);
    this.#offset += 4;
    return view.getUint32(0, false);
  }

  field(): Uint8Array {
    const length = this.u32();
    if (this.#offset + length > this.bytes.length) throw new PickleError('truncated pickle');
    const out = this.bytes.subarray(this.#offset, this.#offset + length);
    this.#offset += length;
    return out;
  }

  end(): void {
    if (this.#offset !== this.bytes.length) throw new PickleError('trailing bytes in pickle');
  }
}

function decodeKeys(plain: Uint8Array): PickledKeys {
  const outer = new Reader(plain);
  const umkSecret = outer.field();
  const uekSecret = outer.field();
  const listReader = new Reader(outer.field());
  outer.end();
  const count = listReader.u32();
  const spaceKeys: PickledSpaceKey[] = [];
  for (let i = 0; i < count; i++) {
    const item = new Reader(listReader.field());
    const spaceId = new TextDecoder('utf-8', { fatal: true }).decode(item.field());
    const epochBytes = item.field();
    const bundle = item.field();
    item.end();
    if (epochBytes.length !== 8 || bundle.length !== BUNDLE_LENGTH)
      throw new PickleError('bad space key');
    const epoch = new DataView(epochBytes.buffer, epochBytes.byteOffset, 8).getBigUint64(0, false);
    if (epoch > BigInt(Number.MAX_SAFE_INTEGER)) throw new PickleError('bad epoch');
    spaceKeys.push({ spaceId, epoch: Number(epoch), bundle: bundle.slice() });
  }
  listReader.end();
  if (umkSecret.length !== 32 || uekSecret.length !== 32) throw new PickleError('bad user keys');
  return { umkSecret: umkSecret.slice(), uekSecret: uekSecret.slice(), spaceKeys };
}

export function pickle(pickleKey: Uint8Array, keys: PickledKeys, owner: PickleOwner): Uint8Array {
  if (keys.umkSecret.length !== 32 || keys.uekSecret.length !== 32)
    throw new PickleError('bad user keys');
  if (keys.spaceKeys.some((k) => k.bundle.length !== BUNDLE_LENGTH))
    throw new PickleError('bad space key');
  const { nonce, ciphertext } = seal(pickleKey, encodeKeys(keys), aad(owner));
  return concatBytes(Uint8Array.of(PICKLE_VERSION), nonce, ciphertext);
}

export function unpickle(pickleKey: Uint8Array, blob: Uint8Array, owner: PickleOwner): PickledKeys {
  if (blob[0] !== PICKLE_VERSION) throw new PickleError('unknown pickle version');
  let plain: Uint8Array;
  try {
    plain = open(
      pickleKey,
      blob.subarray(1, 1 + NONCE_LENGTH),
      blob.subarray(1 + NONCE_LENGTH),
      aad(owner),
    );
  } catch (error) {
    if (error instanceof AeadError)
      throw new PickleError('pickle does not open for this key and device');
    throw error;
  }
  return decodeKeys(plain);
}
