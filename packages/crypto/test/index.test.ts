import { describe, expect, it } from 'vitest';
import * as crypto from '../src/index.js';

const V1_ONLY_EXPORTS = [
  'deriveKeys',
  'decryptRecord',
  'buildAad',
  'generateWalletKey',
  'sealWalletKey',
  'openWalletKey',
  'rotateWalletKey',
  'generateRecoveryCode',
  'wrapPrivateKeyWithRecovery',
  'unwrapPrivateKeyWithRecovery',
  'generateUserKeypair',
  'wrapPrivateKey',
  'unwrapPrivateKey',
];

describe('@moneta/crypto entry point', () => {
  it('has no `v2` namespace export', () => {
    expect('v2' in crypto).toBe(false);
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
