import { describe, expect, it } from 'vitest';
import {
  AadMismatchError,
  decryptRecord,
  deriveKeys,
  encryptRecord,
  generateRecoveryCode,
  generateSalt,
  generateUserKeypair,
  generateWalletKey,
  openWalletKey,
  rotateWalletKey,
  sealWalletKey,
  unwrapPrivateKey,
  unwrapPrivateKeyWithRecovery,
  wrapPrivateKey,
  wrapPrivateKeyWithRecovery,
} from '../src/index.js';

const SCHEMA_VERSION = 1;

async function registerUser(password: string) {
  const salt = generateSalt();
  const { authKey, kek } = await deriveKeys(password, salt);
  const { sk, pk } = generateUserKeypair();
  const encPrivKey = wrapPrivateKey(sk, kek);
  return { salt, authKey, kek, sk, pk, encPrivKey };
}

// TODO(phase-1): remove .skip once the crypto core is implemented — ROADMAP Phase 1
describe.skip('full scenario: sharing a wallet and revoking access', () => {
  it('A creates a wallet, shares it with B, B can read, revoking B removes B access', async () => {
    const alice = await registerUser('mật-khẩu-của-alice');
    const bob = await registerUser('mật-khẩu-của-bob');

    const walletId = '01927000-0000-7000-8000-000000000001';
    const walletKey = generateWalletKey();

    const recordId = '01927000-0000-7000-8000-00000000000a';
    const payload = { amount: 125_000, currency: 'VND', occurredAt: 1_754_870_400, note: 'cà phê' };

    const record = encryptRecord({
      walletKey,
      walletId,
      recordId,
      keyVersion: 1,
      schemaVersion: SCHEMA_VERSION,
      payload,
    });

    // Share: Alice wraps walletKey with Bob's public key
    const wrappedForBob = sealWalletKey(walletKey, bob.pk);
    const bobWalletKey = openWalletKey(wrappedForBob, bob.sk, bob.pk);

    expect(decryptRecord({ walletKey: bobWalletKey, record })).toEqual(payload);

    // Revoke Bob: rotate the key, re-encrypt every record
    const rotated = rotateWalletKey({
      oldWalletKey: walletKey,
      oldKeyVersion: 1,
      walletId,
      records: [record],
      remainingMembers: [{ userId: 'alice', pk: alice.pk }],
    });

    expect(rotated.newKeyVersion).toBe(2);
    expect(rotated.wrappedKeys).not.toHaveProperty('bob');

    const aliceNewKey = openWalletKey(rotated.wrappedKeys.alice!, alice.sk, alice.pk);
    expect(decryptRecord({ walletKey: aliceNewKey, record: rotated.reencrypted[0]! })).toEqual(
      payload,
    );

    // Bob still holds the old key, so he cannot read the rotated version
    expect(() =>
      decryptRecord({ walletKey: bobWalletKey, record: rotated.reencrypted[0]! }),
    ).toThrow();
  });
});

// TODO(phase-1): remove .skip once the crypto core is implemented — ROADMAP Phase 1
describe.skip('password change', () => {
  it('only re-wraps the private key, record ciphertext is unchanged', async () => {
    const salt = generateSalt();
    const { kek } = await deriveKeys('mật-khẩu-cũ', salt);
    const { sk } = generateUserKeypair();
    const encPrivKey = wrapPrivateKey(sk, kek);

    const newSalt = generateSalt();
    const { kek: newKek } = await deriveKeys('mật-khẩu-mới', newSalt);
    const rewrapped = wrapPrivateKey(unwrapPrivateKey(encPrivKey, kek), newKek);

    expect(unwrapPrivateKey(rewrapped, newKek)).toEqual(sk);
    expect(() => unwrapPrivateKey(rewrapped, kek)).toThrow();
  });
});

// TODO(phase-1): remove .skip once the crypto core is implemented — ROADMAP Phase 1
describe.skip('recovery via recovery code', () => {
  it('unwraps the private key after the password has been forgotten', async () => {
    const { sk } = generateUserKeypair();
    const code = generateRecoveryCode();

    expect(code.split(' ')).toHaveLength(12);

    const blob = wrapPrivateKeyWithRecovery(sk, code);
    expect(unwrapPrivateKeyWithRecovery(blob, code)).toEqual(sk);
    expect(() => unwrapPrivateKeyWithRecovery(blob, generateRecoveryCode())).toThrow();
  });
});

// TODO(phase-1): remove .skip once the crypto core is implemented — ROADMAP Phase 1
describe.skip('AAD binding', () => {
  it('swapping a ciphertext onto another record must throw AadMismatchError', () => {
    const walletKey = generateWalletKey();
    const walletId = '01927000-0000-7000-8000-000000000001';
    const base = { walletKey, walletId, keyVersion: 1, schemaVersion: SCHEMA_VERSION };

    const a = encryptRecord({ ...base, recordId: 'aaaa', payload: { amount: 1 } });
    const b = encryptRecord({ ...base, recordId: 'bbbb', payload: { amount: 2 } });

    const swapped = { ...b, nonce: a.nonce, ciphertext: a.ciphertext };
    expect(() => decryptRecord({ walletKey, record: swapped })).toThrow(AadMismatchError);
  });
});

// TODO(phase-1): remove .skip once the crypto core is implemented — ROADMAP Phase 1
describe.skip('padding', () => {
  it('a short and a long note produce ciphertext of the same length under 256 bytes', () => {
    const walletKey = generateWalletKey();
    const base = {
      walletKey,
      walletId: '01927000-0000-7000-8000-000000000001',
      recordId: '01927000-0000-7000-8000-00000000000b',
      keyVersion: 1,
      schemaVersion: SCHEMA_VERSION,
    };

    const short = encryptRecord({ ...base, payload: { amount: 1, note: 'a' } });
    const long = encryptRecord({ ...base, payload: { amount: 1, note: 'a'.repeat(40) } });

    expect(short.ciphertext.length).toBe(long.ciphertext.length);
  });
});
