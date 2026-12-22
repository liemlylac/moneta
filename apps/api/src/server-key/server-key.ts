import {
  decodeServerKey,
  generateServerKey,
  serverKeyFromSeed,
  serverKeyId,
  signWithServerKey,
} from '@moneta/crypto';
import { link, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { inspect } from 'node:util';
import { z } from 'zod';
import type { MonetaConfig } from '../config/index.js';

export interface ServerKeyStore {
  current: { id: string; publicKey: Uint8Array };
  sign: (message: Uint8Array) => Uint8Array;
  retired: { id: string; publicKey: Uint8Array; expiredAt: string }[];
}

const seedFileSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}\n$/)
  .length(44);

async function readSeed(path: string): Promise<Uint8Array> {
  const text = await readFile(path, 'utf8');
  if (!seedFileSchema.safeParse(text).success)
    throw new Error(`Invalid server signing key at ${path}`);
  const seed = Buffer.from(text, 'base64url');
  if (text !== seed.toString('base64url') + '\n') {
    throw new Error(`Invalid server signing key at ${path}`);
  }
  return seed;
}

async function loadOrCreateKey(path: string) {
  try {
    return serverKeyFromSeed(await readSeed(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  const generated = generateServerKey();
  const directory = dirname(path);
  await mkdir(directory, { recursive: true });
  const temp = join(
    directory,
    `.signing-key-${Buffer.from(generated.publicKey).toString('hex')}.tmp`,
  );
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(Buffer.from(generated.secretKey).toString('base64url') + '\n');
      await file.sync();
    } finally {
      await file.close();
    }
    try {
      await link(temp, path);
      return generated;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      return serverKeyFromSeed(await readSeed(path));
    }
  } finally {
    await unlink(temp);
  }
}

const expirySchema = z.iso.datetime({ offset: true });

function loadRetiredKeys(
  entries: MonetaConfig['server']['old_signing_keys'],
  currentPublicKey: Uint8Array,
): ServerKeyStore['retired'] {
  const seen = new Set([Buffer.from(currentPublicKey).toString('hex')]);
  return Object.entries(entries).map(([id, entry]) => {
    let publicKey: Uint8Array;
    try {
      publicKey = decodeServerKey(entry.key);
    } catch {
      throw new Error(`Invalid retired server key for ${id}`);
    }
    const encoded = Buffer.from(publicKey).toString('hex');
    if (seen.has(encoded)) throw new Error(`Duplicate server public key for ${id}`);
    if (serverKeyId(publicKey) !== id) throw new Error(`Mismatched retired server key id ${id}`);
    seen.add(encoded);
    const expiry = expirySchema.safeParse(entry.expired_at);
    if (!expiry.success) throw new Error(`Invalid expiry for retired server key ${id}`);
    return { id, publicKey, expiredAt: expiry.data };
  });
}

export async function loadServerKey(config: Pick<MonetaConfig, 'server'>): Promise<ServerKeyStore> {
  const { signing_key_path: path, old_signing_keys: oldKeys } = config.server;
  const { publicKey, secretKey } = await loadOrCreateKey(path);
  const current = { id: serverKeyId(publicKey), publicKey };
  const retired = loadRetiredKeys(oldKeys, publicKey);
  const describe = () => ({ current: current.id, retired: retired.map(({ id }) => id) });
  const store = {
    current,
    sign: (message: Uint8Array) => signWithServerKey(secretKey, message),
    retired,
    toJSON: describe,
    [inspect.custom]: describe,
  };
  return store;
}
