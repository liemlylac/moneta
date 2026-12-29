import * as C from '@moneta/crypto';
import { toBase64url as b64 } from '@moneta/schema';
import { expect, it, vi } from 'vitest';
import { createRemoteSync } from '../../src/client/remote-sync.js';
import { MemoryCertificateStore } from '../../src/local/certificate-store.js';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { MemoryTrustStore } from '../../src/local/trust-store.js';

const ownUser = { userId: 'u_alice', serverName: 'a.example' };
const { umk } = C.generateUserKeys();
const spaceId = '01890a5d-ac96-774b-bcce-b30200000000';
async function device(n: number, createdAt = 1) {
  const deviceId = spaceId.slice(0, -1) + String(n);
  const dskPub = C.publicKeyFromJwk(await new C.MemoryKeyStore().generateSigningKey());
  const cert = { ...ownUser, deviceId, dskPub, securityLevel: 'software' as const, createdAt };
  const certSig = C.signObject(C.deviceCertCodec, cert, umk.secretKey);
  return { object: { ...cert, dskPub: b64(dskPub) }, signature: b64(certSig) };
}
const first = await device(1),
  second = await device(2);
async function setup() {
  const trust = new MemoryTrustStore();
  await trust.pin('own', { ...ownUser, umkPub: umk.publicKey });
  await trust.pinSpaceKind(spaceId, 'ledger');
  const certificates = new MemoryCertificateStore();
  const context = { ownUser, certificates, openEvidence: async () => undefined };
  const warn = vi.fn();
  const answer = {
    ...ownUser,
    umkPub: b64(umk.publicKey),
    devices: [first, second],
    rotations: [],
    revocations: [],
    uekBinding: null,
  };
  const call = vi.fn();
  async function restart() {
    call.mockResolvedValueOnce({ members: [] }).mockResolvedValueOnce(answer);
    const remote = createRemoteSync({ call }, trust, context, (warning) => {
      warn(warning);
    });
    return (await remote.beginPull(spaceId, new MemoryLocalStore())).lookup;
  }
  return { restart, answer, certificates, warn };
}

it.each(['missing', 'changed'])(
  'retains the unrequested device when %s after restart',
  async (reason) => {
    const { restart, answer, certificates, warn } = await setup();
    const save = vi.spyOn(certificates, 'save');
    expect((await (await restart()).fetch(first.object.deviceId))?.cert.deviceId).toBe(
      first.object.deviceId,
    );
    expect(save).toHaveBeenCalledTimes(1);
    expect((await certificates.read()).map((c) => c.cert.deviceId)).toEqual([
      first.object.deviceId,
      second.object.deviceId,
    ]);
    expect(warn).not.toHaveBeenCalledWith({ code: 'W2', ...ownUser });
    answer.devices = reason === 'missing' ? [first] : [first, await device(2, 2)];
    const lookup = await restart();
    const old = await lookup.fetch(second.object.deviceId);
    expect(warn).toHaveBeenCalledWith({ code: 'W2', ...ownUser });
    expect(b64(old!.certSig)).toBe(second.signature);
    expect(b64(old!.cert.dskPub)).toBe(second.object.dskPub);
  },
);

it('exposes neither author before the batch settles or after failure', async () => {
  const { restart, certificates, warn } = await setup();
  const lookup = await restart();
  let fail!: (e: Error) => void;
  const pending = new Promise<void>((_, reject) => {
    fail = reject;
  });
  const save = vi.spyOn(certificates, 'save').mockReturnValueOnce(pending);
  const result = lookup.fetch(first.object.deviceId);
  await vi.waitFor(() => {
    expect(save).toHaveBeenCalledOnce();
  });
  expect(await lookup.held(first.object.deviceId)).toBeUndefined();
  expect(await lookup.held(second.object.deviceId)).toBeUndefined();
  fail(Error('disk'));
  await expect(result).rejects.toThrow('disk');
  expect(await lookup.held(first.object.deviceId)).toBeUndefined();
  expect(await lookup.held(second.object.deviceId)).toBeUndefined();
  expect(await certificates.read()).toEqual([]);
  expect(warn).not.toHaveBeenCalled();
});
