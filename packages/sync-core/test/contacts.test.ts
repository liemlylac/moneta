import { generateUserKeys, handleClaimCodec, signObject, uekBindingCodec } from '@moneta/crypto';
import { type Endpoint } from '@moneta/protocol';
import { toBase64url as encode } from '@moneta/schema';
import { expect, it, vi } from 'vitest';
import { MemoryTrustStore } from '../src/local/trust-store.js';
import { createContacts } from '../src/client/contacts.js';

const me = { userId: 'u_alice', serverName: 'a.example' };
const peer = { ...me, userId: 'u_bob' };
const handle = '@Bob:a.example';
async function fixture() {
  const keys = generateUserKeys(),
    trust = new MemoryTrustStore();
  await trust.pin('own', { ...me, umkPub: keys.umk.publicKey });
  const { umk, uek } = generateUserKeys();
  const object = { ...peer, username: 'bob', issuedAt: 1 };
  const binding = { ...peer, uekPub: uek.publicKey };
  const d = {
    ...peer,
    umkPub: encode(umk.publicKey),
    devices: [],
    rotations: [],
    revocations: [],
    handleClaim: { object, signature: encode(signObject(handleClaimCodec, object, umk.secretKey)) },
    uekBinding: {
      object: { ...peer, uekPub: encode(uek.publicKey) },
      signature: encode(signObject(uekBindingCodec, binding, umk.secretKey)),
    },
  };
  const call = vi.fn(async (e: Endpoint) => e.response.parse(d));
  const write = vi.fn();
  const api = createContacts({
    ownUser: me,
    keys,
    trust,
    call,
    write,
    heldCerts: [],
    openEvidence: async () => undefined,
  } as unknown as Parameters<typeof createContacts>[0]);
  return { api, call, write, trust, d, object, umk };
}
it('normalizes locally, checks the selected server and pins the exact match', async () => {
  const { api, call, trust, umk } = await fixture();
  for (const bad of ['@Bob:other.example', '@Bob:a.example:extra', 'Bob'])
    await expect(api.lookup(bad)).rejects.toThrow();
  expect(call).not.toHaveBeenCalled();
  expect(await api.lookup(handle)).toMatchObject({
    userId: peer.userId,
    username: 'bob',
    warnings: [{ code: 'W11', ...peer }],
  });
  expect(await trust.getPin('contact', peer)).toEqual({ ...peer, umkPub: umk.publicKey });
});
it.each([
  { userId: 'u_bobby' },
  { username: 'bobby' },
  { serverName: 'b.example' },
  { issuedAt: 2 },
])('rejects inconsistent claim %o before pinning', async (change) => {
  const { api, object, d, umk, trust, write } = await fixture();
  Object.assign(object, change);
  if (!('issuedAt' in change))
    d.handleClaim.signature = encode(signObject(handleClaimCodec, object, umk.secretKey));
  await expect(api.request(handle, peer.userId)).rejects.toThrow('contact_check_failed');
  expect(await trust.getPin('contact', peer)).toBeUndefined();
  expect(write).not.toHaveBeenCalled();
});
it('rejects retargeting, wrong directory identity, bad binding and replacement', async () => {
  const { api, d, trust, write } = await fixture();
  await expect(api.request(handle, 'u_bobby')).rejects.toThrow();
  await expect(api.accept('u_bobby')).rejects.toThrow();
  const sig = d.uekBinding.signature;
  d.uekBinding.signature = d.handleClaim.signature;
  await expect(api.accept(peer.userId)).rejects.toThrow();
  expect(await trust.getPin('contact', peer)).toBeUndefined();
  d.uekBinding.signature = sig;
  const pin = { ...peer, umkPub: generateUserKeys().umk.publicKey };
  await trust.pin('contact', pin);
  await expect(api.lookup(handle)).rejects.toThrow();
  expect(await trust.getPin('contact', peer)).toEqual(pin);
  expect(write).not.toHaveBeenCalled();
});
