import { hkdfSync } from 'node:crypto';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { describe, expect, it } from 'vitest';
import * as e from '../src/escrow.js';
import { hkdf } from '../src/kdf.js';

const OWNER = { userId: 'u_abc', serverName: 'example.com' };
const PASSWORD = 'correct horse';
const NEW_PASSWORD = 'new escrow password';
const ENTROPY = Uint8Array.from({ length: 16 }, (_, i) => i);
const randomKey = (): Uint8Array => crypto.getRandomValues(new Uint8Array(32));
const rejects = (promise: Promise<unknown>) => expect(promise).rejects.toThrow(e.EscrowError);
const policy =
  (password: string, login = 'x') =>
  () => {
    e.checkEscrowPassword(password, login);
  };

describe('escrow password, pepper, salt_e and escrow_key', () => {
  it('accepts 8+ characters after NFKC that differ from the login password', () => {
    expect(policy('1234567a', 'login password')).not.toThrow();
    expect(policy('\u00e9'.repeat(8))).not.toThrow();
  });

  it('rejects < 8 code points, digit-only PINs (any script, NFKC), the login password', () => {
    const pins = ['12345678', '\u0661'.repeat(8), '\uff11'.repeat(8)];
    for (const bad of ['1234567', '😀'.repeat(7), 'e\u0301'.repeat(7), ...pins])
      expect(policy(bad)).toThrow(e.EscrowError);
    expect(policy('cafe\u0301-password', 'caf\u00e9-password')).toThrow(e.EscrowError);
  });

  it('makes a fresh 32-byte pepper and 16-byte salt_e every time', () => {
    expect(e.generatePepper()).toHaveLength(32);
    expect(e.generateEscrowSalt()).toHaveLength(16);
    expect(e.generatePepper()).not.toEqual(e.generatePepper());
    expect(e.generateEscrowSalt()).not.toEqual(e.generateEscrowSalt());
  });

  it('is Argon2id m=19456 t=2 p=1 (known answer from node:crypto argon2Sync)', async () => {
    expect(e.ESCROW_ARGON2ID).toEqual({ m: 19456, t: 2, p: 1, dkLen: 32 });
    const out = await e.stretchEscrowPassword('password', new Uint8Array(16));
    expect(Buffer.from(out).toString('hex')).toBe(
      'dc8e3e1bc1dbfa758d096f5beb2e50357f35dd001dca467842a6b3497ea9cc2b',
    );
  });

  it('applies NFKC, depends on the salt, and rejects bad input', async () => {
    const salt = e.generateEscrowSalt();
    const composed = await e.stretchEscrowPassword('caf\u00e9 pass', salt);
    expect(await e.stretchEscrowPassword('cafe\u0301 pass', salt)).toEqual(composed);
    const otherSalt = await e.stretchEscrowPassword('caf\u00e9 pass', e.generateEscrowSalt());
    expect(otherSalt).not.toEqual(composed);
    await rejects(e.stretchEscrowPassword('', salt));
    for (const bad of [new Uint8Array(15), new Uint8Array(32)])
      await rejects(e.stretchEscrowPassword(PASSWORD, bad));
  });

  it('derives escrow_key = HKDF(stretched || pepper, "moneta:escrow:v2")', () => {
    const [stretched, pepper] = [randomKey(), randomKey()];
    const key = e.deriveEscrowKey(stretched, pepper);
    expect(key).toEqual(hkdf(Uint8Array.of(...stretched, ...pepper), 'moneta:escrow:v2'));
    expect(e.deriveEscrowKey(stretched, randomKey())).not.toEqual(key);
    expect(e.deriveEscrowKey(randomKey(), pepper)).not.toEqual(key);
    for (const bad of [new Uint8Array(0), new Uint8Array(31), new Uint8Array(33)]) {
      expect(() => e.deriveEscrowKey(bad, pepper)).toThrow(e.EscrowError);
      expect(() => e.deriveEscrowKey(stretched, bad)).toThrow(e.EscrowError);
    }
  });
});

describe('escrow blob', () => {
  const key = randomKey();
  const blob = e.sealEscrow(key, ENTROPY, OWNER);

  it('is 0x02 || nonce || ciphertext and opens with the same key and owner', () => {
    expect(blob[0]).toBe(0x02);
    expect(blob).toHaveLength(1 + 24 + 16 + 16);
    expect(e.openEscrow(key, blob, OWNER)).toEqual(ENTROPY);
    expect(e.sealEscrow(key, ENTROPY, OWNER)).not.toEqual(blob);
  });

  it('fails with another key, owner (AAD), tampering, truncation, version, entropy size', () => {
    expect(() => e.openEscrow(randomKey(), blob, OWNER)).toThrow(e.EscrowError);
    for (const owner of [
      { ...OWNER, userId: 'u_abd' },
      { ...OWNER, serverName: 'other.com' },
    ])
      expect(() => e.openEscrow(key, blob, owner)).toThrow(e.EscrowError);
    const bad = [blob.subarray(0, 30), blob.subarray(0, 0), Uint8Array.of(1, ...blob.subarray(1))];
    for (const i of [1, 30, blob.length - 1]) {
      const tampered = blob.slice();
      tampered[i] = (tampered[i] ?? 0) ^ 1;
      bad.push(tampered);
    }
    for (const b of bad) expect(() => e.openEscrow(key, b, OWNER)).toThrow(e.EscrowError);
    for (const entropy of [new Uint8Array(15), new Uint8Array(32)])
      expect(() => e.sealEscrow(key, entropy, OWNER)).toThrow(e.EscrowError);
  });
});

describe('create, restore and change password', async () => {
  const escrow = await e.createEscrow(PASSWORD, ENTROPY, OWNER, e.generatePepper());
  const { pepper, record } = escrow;

  it('stores { v: 2, salt_e, escrow_blob } under "<user_id>:<server_name>"', () => {
    expect(e.escrowRecordKey(OWNER)).toBe('u_abc:example.com');
    expect(pepper).toHaveLength(32);
    expect(record.v).toBe(2);
    expect(record.saltE).toHaveLength(16);
    expect(record.escrowBlob[0]).toBe(0x02);
  });

  it('restores with the password and pepper; fails on a wrong one, owner or version', async () => {
    expect(await e.restoreEscrow(PASSWORD, pepper, record, OWNER)).toEqual(ENTROPY);
    await rejects(e.restoreEscrow('wrong horse', pepper, record, OWNER));
    await rejects(e.restoreEscrow(PASSWORD, e.generatePepper(), record, OWNER));
    await rejects(e.restoreEscrow(PASSWORD, pepper, record, { ...OWNER, userId: 'u_xyz' }));
    await rejects(e.restoreEscrow(PASSWORD, pepper, { ...record, v: 1 }, OWNER));
    for (const bad of ['short', '12345678'])
      await rejects(e.createEscrow(bad, ENTROPY, OWNER, pepper));
    await rejects(e.createEscrow(PASSWORD, ENTROPY, OWNER, new Uint8Array(31)));
  });

  it('pins the AAD layout and escrow_key derivation, checked with independent primitives', async () => {
    const field = (f: string) => [Uint8Array.of(0, 0, 0, Buffer.byteLength(f)), Buffer.from(f)];
    const aad = Buffer.concat(
      ['moneta:escrow-blob:v2', OWNER.userId, OWNER.serverName].flatMap(field),
    );
    // Argon2id is pinned by the known answer above; CI's Node 22 has no crypto.argon2Sync.
    const stretched = await e.stretchEscrowPassword(PASSWORD, record.saltE);
    const ikm = Buffer.concat([stretched, pepper]);
    const key = new Uint8Array(hkdfSync('sha256', ikm, new Uint8Array(0), 'moneta:escrow:v2', 32));
    const nonce = record.escrowBlob.subarray(1, 25);
    const aead = xchacha20poly1305(key, nonce, aad);
    expect(aead.decrypt(record.escrowBlob.subarray(25))).toEqual(ENTROPY);
    // A blob that authenticates but holds a wrong-size entropy is rejected.
    const short = Uint8Array.of(0x02, ...nonce, ...aead.encrypt(new Uint8Array(15)));
    expect(() => e.openEscrow(key, short, OWNER)).toThrow(e.EscrowError);
  });

  it('cannot be opened from the blob alone or the pepper alone', async () => {
    const stretched = await e.stretchEscrowPassword(PASSWORD, record.saltE);
    // Cloud blob and password, without the pepper.
    for (const k of [stretched, e.deriveEscrowKey(stretched, new Uint8Array(32))])
      expect(() => e.openEscrow(k, record.escrowBlob, OWNER)).toThrow(e.EscrowError);
    // Server pepper and password, without the blob: any other blob fails.
    const other = (await e.createEscrow(PASSWORD, ENTROPY, OWNER, e.generatePepper())).record;
    await rejects(e.restoreEscrow(PASSWORD, pepper, other, OWNER));
  });

  it('changing the password takes the new pepper, rotates salt_e and rewrites the blob', async () => {
    const fresh = e.generatePepper();
    const next = await e.changeEscrowPassword(PASSWORD, NEW_PASSWORD, escrow, OWNER, fresh);
    expect(next.pepper).toEqual(fresh);
    expect(next.record.saltE).not.toEqual(record.saltE);
    expect(next.record.escrowBlob).not.toEqual(record.escrowBlob);
    expect(await e.restoreEscrow(NEW_PASSWORD, next.pepper, next.record, OWNER)).toEqual(ENTROPY);
    await rejects(e.restoreEscrow(PASSWORD, next.pepper, next.record, OWNER));
    await rejects(e.restoreEscrow(NEW_PASSWORD, pepper, next.record, OWNER));
    const change = (pw: string, current: e.Escrow) =>
      rejects(e.changeEscrowPassword(pw, NEW_PASSWORD, current, OWNER, e.generatePepper()));
    await change('wrong horse', escrow);
    await change(PASSWORD, { pepper: e.generatePepper(), record });
  });
});
