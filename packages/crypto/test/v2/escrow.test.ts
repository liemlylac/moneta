import { describe, expect, it } from 'vitest';
import * as e from '../../src/v2/escrow.js';
import { hkdf } from '../../src/v2/kdf.js';

const OWNER = { userId: 'u_abc', serverName: 'example.com' };
const PASSWORD = 'correct horse';
const NEW_PASSWORD = 'new escrow password';
const ENTROPY = Uint8Array.from({ length: 16 }, (_, i) => i);
const randomKey = (): Uint8Array => crypto.getRandomValues(new Uint8Array(32));
const policy =
  (password: string, login = 'x') =>
  () => {
    e.checkEscrowPassword(password, login);
  };

describe('escrow password, pepper, salt_e and escrow_key', () => {
  it('accepts 8+ characters after NFKC that differ from the login password', () => {
    expect(policy('12345678', 'login password')).not.toThrow();
    expect(policy('\u00e9'.repeat(8))).not.toThrow();
  });

  it('rejects fewer than 8 code points and the login password in any composition', () => {
    for (const short of ['1234567', '😀'.repeat(7), 'e\u0301'.repeat(7)])
      expect(policy(short)).toThrow(e.EscrowError);
    expect(policy('cafe\u0301-password', 'caf\u00e9-password')).toThrow(e.EscrowError);
  });

  it('makes a fresh 32-byte pepper and 16-byte salt_e every time', () => {
    expect(e.generatePepper()).toHaveLength(32);
    expect(e.generateEscrowSalt()).toHaveLength(16);
    expect(e.generatePepper()).not.toEqual(e.generatePepper());
    expect(e.generateEscrowSalt()).not.toEqual(e.generateEscrowSalt());
  });

  it('is Argon2id m=19456 t=2 p=1 (known answer from node:crypto argon2Sync)', () => {
    expect(e.ESCROW_ARGON2ID).toEqual({ m: 19456, t: 2, p: 1, dkLen: 32 });
    const out = e.stretchEscrowPassword('password', new Uint8Array(16));
    expect(Buffer.from(out).toString('hex')).toBe(
      'dc8e3e1bc1dbfa758d096f5beb2e50357f35dd001dca467842a6b3497ea9cc2b',
    );
  });

  it('applies NFKC, depends on the salt, and rejects bad input', () => {
    const salt = e.generateEscrowSalt();
    const composed = e.stretchEscrowPassword('caf\u00e9 pass', salt);
    expect(e.stretchEscrowPassword('cafe\u0301 pass', salt)).toEqual(composed);
    expect(e.stretchEscrowPassword('caf\u00e9 pass', e.generateEscrowSalt())).not.toEqual(composed);
    expect(() => e.stretchEscrowPassword('', salt)).toThrow(e.EscrowError);
    for (const bad of [new Uint8Array(15), new Uint8Array(32)])
      expect(() => e.stretchEscrowPassword(PASSWORD, bad)).toThrow(e.EscrowError);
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

describe('create, restore and change password', () => {
  const escrow = e.createEscrow(PASSWORD, ENTROPY, OWNER);
  const { pepper, record } = escrow;

  it('stores { v: 2, salt_e, escrow_blob } under "<user_id>:<server_name>"', () => {
    expect(e.escrowRecordKey(OWNER)).toBe('u_abc:example.com');
    expect(pepper).toHaveLength(32);
    expect(record.v).toBe(2);
    expect(record.saltE).toHaveLength(16);
    expect(record.escrowBlob[0]).toBe(0x02);
  });

  it('restores with the password and pepper; fails on a wrong one, owner or version', () => {
    expect(e.restoreEscrow(PASSWORD, pepper, record, OWNER)).toEqual(ENTROPY);
    const fail =
      (pw: string, pep: Uint8Array, rec: e.EscrowRecord, owner = OWNER) =>
      () =>
        e.restoreEscrow(pw, pep, rec, owner);
    expect(fail('wrong horse', pepper, record)).toThrow(e.EscrowError);
    expect(fail(PASSWORD, e.generatePepper(), record)).toThrow(e.EscrowError);
    expect(fail(PASSWORD, pepper, record, { ...OWNER, userId: 'u_xyz' })).toThrow(e.EscrowError);
    expect(fail(PASSWORD, pepper, { ...record, v: 1 })).toThrow(e.EscrowError);
    expect(() => e.createEscrow('short', ENTROPY, OWNER)).toThrow(e.EscrowError);
  });

  it('cannot be opened from the blob alone or the pepper alone', () => {
    const stretched = e.stretchEscrowPassword(PASSWORD, record.saltE);
    // Cloud blob and password, without the pepper.
    for (const k of [stretched, e.deriveEscrowKey(stretched, new Uint8Array(32))])
      expect(() => e.openEscrow(k, record.escrowBlob, OWNER)).toThrow(e.EscrowError);
    // Server pepper and password, without the blob: any other blob fails.
    const other = e.createEscrow(PASSWORD, ENTROPY, OWNER).record;
    expect(() => e.restoreEscrow(PASSWORD, pepper, other, OWNER)).toThrow(e.EscrowError);
  });

  it('changing the password rotates pepper and salt_e and rewrites the blob', () => {
    const next = e.changeEscrowPassword(PASSWORD, NEW_PASSWORD, escrow, OWNER);
    expect(next.pepper).not.toEqual(pepper);
    expect(next.record.saltE).not.toEqual(record.saltE);
    expect(next.record.escrowBlob).not.toEqual(record.escrowBlob);
    expect(e.restoreEscrow(NEW_PASSWORD, next.pepper, next.record, OWNER)).toEqual(ENTROPY);
    expect(() => e.restoreEscrow(PASSWORD, next.pepper, next.record, OWNER)).toThrow(e.EscrowError);
    expect(() => e.restoreEscrow(NEW_PASSWORD, pepper, next.record, OWNER)).toThrow(e.EscrowError);
    const change = (pw: string, current: e.Escrow) => () =>
      e.changeEscrowPassword(pw, NEW_PASSWORD, current, OWNER);
    expect(change('wrong horse', escrow)).toThrow(e.EscrowError);
    expect(change(PASSWORD, { pepper: e.generatePepper(), record })).toThrow(e.EscrowError);
  });
});
