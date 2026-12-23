import { describe, expect, it } from 'vitest';
import { trustStoreConformance } from '../src/local/trust-conformance.js';
import { MemoryTrustStore, type TrustStore } from '../src/local/trust-store.js';

trustStoreConformance('memory', async () => {
  const store = new MemoryTrustStore();
  return { store, reopen: async () => store };
});

const ID = '01938c2a-0000-7000-8000-0000000000e1';
const user = { userId: 'u_abc', serverName: 'a.example' };
const [key, sig] = [new Uint8Array(32), new Uint8Array(64)];
const obligation = {
  ...{ id: 'x', spaceId: ID, trigger: 'leave', action: 'remove', observedEpoch: 0 },
  ...{ attempts: 0, batchId: null, done: false, dismissed: false },
};
const revocation = { ...user, deviceId: ID, reason: 'retired', revokedAt: 1, cutoffs: [] };
const cut = { spaceId: ID, devSeq: 1 };
const rotation = { ...user, oldUmkPub: key, newUmkPub: key.map(() => 1), newUekPub: key };

// Values the types forbid, as a corrupt row or a careless caller would pass them.
const bad = (value: unknown) => value as never;
type Call = (store: TrustStore) => Promise<unknown>;

describe('TrustStore input validation', () => {
  it.each<[string, Call]>([
    ['bad user id', (s) => s.pin('contact', { ...user, userId: 'bob', umkPub: key })],
    ['flag on a pin', (s) => s.pin('own', bad({ ...user, umkPub: key, verified: true }))],
    ['bad repin', (s) => s.repin('own', key, { ...user, umkPub: sig })],
    ['payload as evidence', (s) => s.addEvidence(bad({ payload: {} }))],
    ['bad revocation', (s) => s.addRevocation(bad({ revocation, signature: key }), key)],
    ['bad admitting key', (s) => s.addRevocation(bad({ revocation, signature: sig }), sig)],
    [
      'rotation to the same key',
      (s) => s.addRotation({ rotation: { ...rotation, newUmkPub: key }, oldSig: sig, newSig: sig }),
    ],
    ['bad kind', (s) => s.pinSpaceKind(ID, bad('wallet'))],
    ['bad space id', (s) => s.pinSpaceKind('x', 'chat')],
    ['bad server name', (s) => s.pinServer({ serverName: 'A', serverKey: key, discovery: '' })],
    [
      'bad server key',
      (s) => s.replaceServerPin({ serverName: 'a.example', serverKey: sig, discovery: '' }),
    ],
    ['bad obligation', (s) => s.addObligation({ ...obligation, id: 'a b' })],
    [
      'revocation with duplicate cutoffs',
      (s) =>
        s.addRevocation(
          bad({ revocation: { ...revocation, cutoffs: [cut, cut] }, signature: sig }),
          key,
        ),
    ],
    [
      'revocation with a bad device id',
      (s) =>
        s.addRevocation(bad({ revocation: { ...revocation, deviceId: 'd' }, signature: sig }), key),
    ],
    [
      'obligation with a bad subject user',
      (s) => s.addObligation({ ...obligation, subjectUser: { ...user, userId: 'bob' } }),
    ],
  ])('refuses a %s', async (_, call) => {
    await expect(call(new MemoryTrustStore())).rejects.toThrow(/^trust store: invalid$/);
  });

  it('keeps only the bytes of a view into a larger buffer', async () => {
    const store = new MemoryTrustStore();
    const umkPub = new Uint8Array(new ArrayBuffer(128), 16, 32).fill(5);
    await store.pin('contact', { ...user, umkPub });
    const held = await store.getPin('contact', user);
    expect(held?.umkPub).toEqual(new Uint8Array(32).fill(5));
    expect(held?.umkPub.buffer.byteLength).toBe(32);
  });

  it('accepts the valid forms the cases above break', async () => {
    const store = new MemoryTrustStore();
    const signed = { revocation: { ...revocation, cutoffs: [cut] }, signature: sig };
    await store.addRevocation(bad(signed), key);
    await store.addRotation({ rotation, oldSig: sig, newSig: sig });
    await expect(store.addObligation(obligation)).resolves.toBe(true);
  });
});
