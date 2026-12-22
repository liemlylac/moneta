import { describe, expect, it } from 'vitest';
import * as crypto from '../src/index.js';
import * as v2Module from '../src/v2/index.js';

const V1_ONLY_EXPORTS = [
  'deriveKeys',
  'decryptRecord',
  'buildAad',
  'generateWalletKey',
  'sealWalletKey',
  'openWalletKey',
  'rotateWalletKey',
  'encryptFile',
  'decryptFile',
  'generateRecoveryCode',
  'wrapPrivateKeyWithRecovery',
  'unwrapPrivateKeyWithRecovery',
  'generateUserKeypair',
  'wrapPrivateKey',
  'unwrapPrivateKey',
];

describe('@moneta/crypto entry point', () => {
  it('exports every v2 symbol flat, bound to the same implementation', () => {
    for (const [name, value] of Object.entries(v2Module)) {
      expect(crypto[name as keyof typeof crypto], name).toBe(value);
    }
  });

  it('exports nothing besides the v2 API and the v2 alias', () => {
    const extra = Object.keys(crypto).filter((name) => name !== 'v2' && !(name in v2Module));
    expect(extra).toEqual([]);
  });

  it('keeps `v2` as an alias of the same module', () => {
    expect(Object.keys(crypto.v2).sort()).toEqual(Object.keys(v2Module).sort());
    expect(crypto.v2.generateSpaceKey).toBe(crypto.generateSpaceKey);
  });

  it('no longer exports the v1 API', () => {
    for (const name of V1_ONLY_EXPORTS) {
      expect(name in crypto, name).toBe(false);
    }
  });

  it('generateSpaceKey from the flat export returns a fresh 32-byte key', () => {
    const a = crypto.generateSpaceKey();
    const b = crypto.generateSpaceKey();
    expect(a).toHaveLength(32);
    expect(a).not.toEqual(b);
  });
});
