import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bytesToHex, hexToBytes } from '@noble/ciphers/utils.js';
import { decryptRecord, deriveKeys, encryptRecord } from '../src/index.js';

interface VectorsFile {
  argon2: {
    password: string;
    saltHex: string;
    params: { memoryKiB: number; iterations: number; parallelism: number };
    authKeyHex: string;
    kekHex: string;
  };
  record: {
    walletKeyHex: string;
    walletId: string;
    recordId: string;
    keyVersion: number;
    schemaVersion: number;
    nonceHex: string;
    payload: unknown;
    ciphertextHex: string;
  };
}

const vectorsPath = fileURLToPath(new URL('./vectors.json', import.meta.url));
const vectors = JSON.parse(readFileSync(vectorsPath, 'utf-8')) as VectorsFile;

// Per AGENTS.md invariant #8 and ROADMAP Phase 1: these vectors are immutable. A failing
// vector means a breaking change for existing user data — stop and report it, do not "fix"
// the vector to match new output.
describe('test vectors (immutable)', () => {
  it('deriveKeys reproduces the fixed authKey/kek for a fixed password + salt', async () => {
    const { argon2 } = vectors;
    const { authKey, kek } = await deriveKeys(argon2.password, hexToBytes(argon2.saltHex));
    expect(bytesToHex(authKey)).toBe(argon2.authKeyHex);
    expect(bytesToHex(kek)).toBe(argon2.kekHex);
  });

  it('encryptRecord reproduces the fixed ciphertext for a fixed nonce + payload', () => {
    const { record } = vectors;
    const encrypted = encryptRecord({
      walletKey: hexToBytes(record.walletKeyHex),
      walletId: record.walletId,
      recordId: record.recordId,
      keyVersion: record.keyVersion,
      schemaVersion: record.schemaVersion,
      payload: record.payload,
      nonce: hexToBytes(record.nonceHex),
    });

    expect(bytesToHex(encrypted.ciphertext)).toBe(record.ciphertextHex);
    expect(
      decryptRecord({ walletKey: hexToBytes(record.walletKeyHex), record: encrypted }),
    ).toEqual(record.payload);
  });
});
