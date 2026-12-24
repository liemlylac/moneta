import { describe, expect, it } from 'vitest';
import { verifyDpopProof } from '../../src/dpop.js';
import * as root from '../../src/index.js';
import { checkSsoNonce } from '../../src/sso-nonce.js';

const SERVER = 'example.com';
const USER = { userId: 'u_alice', serverName: SERVER };

async function device() {
  const store = new root.MemoryKeyStore();
  const jkt = root.jwkThumbprint(await store.generateSigningKey());
  return { store, jkt };
}

describe('e2e: SSO with a software key', () => {
  it('binds a native token to one server and one device', async () => {
    const [mine, other] = [await device(), await device()];
    const random = root.generateSsoRandom();
    const tokenNonce = root.ssoNonceString(SERVER, mine.jkt, random);
    expect(checkSsoNonce(tokenNonce, SERVER, mine.jkt, random)).toBe(true);
    expect(checkSsoNonce(tokenNonce, 'evil.example', mine.jkt, random)).toBe(false);
    expect(checkSsoNonce(tokenNonce, SERVER, other.jkt, random)).toBe(false);
    expect(checkSsoNonce(tokenNonce, SERVER, mine.jkt, root.generateSsoRandom())).toBe(false);
  });

  it('exchanges a browser code only with the verifier behind the challenge', async () => {
    const { store, jkt } = await device();
    const { verifier, challenge } = root.createPkcePair();
    const claims = { htm: 'POST', htu: `https://${SERVER}/_moneta/client/v1/sso/google/exchange` };
    const proof = await root.createDpopProof(store, claims);
    expect(verifyDpopProof(proof, { ...claims, jkt })).toMatchObject({ ok: true });
    expect(root.pkceChallenge(verifier) === challenge).toBe(true);
    expect(root.pkceChallenge(root.createPkcePair().verifier) === challenge).toBe(false);
  });
});

describe('e2e: confirming a new recovery key', () => {
  it('asks for two of its words, then backs the user keys up under it', () => {
    const recoveryKey = root.generateRecoveryKey();
    const words = recoveryKey.split(' ');
    const asked = root.recoveryConfirmationIndexes(words.length);
    const retyped = asked.map((i) => recoveryKey.split(' ')[i]);
    expect(asked[0] !== asked[1]).toBe(true);
    expect(retyped.every((word, i) => word !== undefined && word === words[asked[i] ?? -1])).toBe(
      true,
    );

    const keys = root.generateUserKeys();
    const backupKey = root.deriveBackupKey(root.recoveryEntropy(recoveryKey));
    const restored = root.openBackup(backupKey, root.sealBackup(backupKey, keys, USER), USER);
    expect(restored.uek.secretKey.join() === keys.uek.secretKey.join()).toBe(true);
    expect(restored.umk.secretKey.join() === keys.umk.secretKey.join()).toBe(true);
  });
});
