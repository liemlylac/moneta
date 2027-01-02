import { authenticateEntry } from '../../src/local/authorship.js';
import { fixtureDevice } from '../support/device-id.js';
import * as C from '@moneta/crypto';
import { toBase64url as b64 } from '@moneta/schema';
import { afterEach, expect, it, vi } from 'vitest';
import { createRemoteSync } from '../../src/client/remote-sync.js';
import { MemoryCertificateStore } from '../../src/local/certificate-store.js';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { MemoryTrustStore } from '../../src/local/trust-store.js';

afterEach(() => vi.restoreAllMocks());

const ownUser = { userId: 'u_alice', serverName: 'a.example' };
const { umk } = C.generateUserKeys();
const spaceId = '01890a5d-ac96-774b-bcce-b30200000000';
const fixtures = await Promise.all([1, 2, 3, 4].map(() => fixtureDevice(ownUser)));
async function device(n: number, createdAt = 1, user = ownUser, key = umk, claim?: string) {
  const { dskPub } = fixtures[n - 1]!;
  const deviceId = claim ?? C.deriveDeviceId(user, dskPub);
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt };
  const certSig = C.signObject(C.deviceCertCodec, cert, key.secretKey);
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
  return { restart, answer, certificates, warn, trust, call, context };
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

const bob = { ...ownUser, userId: 'u_bob' };
const keys = C.generateUserKeys();
const shared = await device(1, 1, bob, keys.umk);
const third = await device(3, 1, bob, keys.umk);
const forged = await device(4, 1, bob, keys.umk, first.object.deviceId);

it.each([true, false])(
  'isolates an occupied ID (foreign claim first: %s)',
  async (foreignFirst) => {
    const { answer, trust, call, context, certificates, warn } = await setup();
    await trust.pin('contact', { ...bob, umkPub: keys.umk.publicKey });
    const matches = C.deviceIdMatches;
    const collision = vi
      .spyOn(C, 'deviceIdMatches')
      .mockImplementation(
        (cert) =>
          matches(cert) || (cert.userId === bob.userId && cert.deviceId === first.object.deviceId),
      );
    const other = { ...answer, ...bob, umkPub: b64(keys.umk.publicKey), devices: [third, forged] };
    const [winner, loser] = foreignFirst ? [other, answer] : [answer, other];
    const remote = createRemoteSync({ call }, trust, context, (warning) => {
      warn(warning);
    });
    call.mockResolvedValueOnce(winner).mockResolvedValueOnce(loser);
    await remote.directory(winner.userId);
    warn.mockClear();
    const result = await remote.directory(loser.userId);
    expect(result.rejected).toContainEqual({
      kind: 'certificate',
      index: foreignFirst ? 0 : 1,
      reason: 'device_conflict',
    });
    const remaining = foreignFirst ? second : third;
    expect(result.certs.map((c) => b64(c.certSig))).toEqual([remaining.signature]);
    expect(warn).not.toHaveBeenCalledWith({ code: 'W8', deviceId: first.object.deviceId, at: 1 });
    const saved = await certificates.read();
    expect(saved.find((c) => c.cert.deviceId === first.object.deviceId)?.cert.userId).toBe(
      winner.userId,
    );
    expect(saved.map((c) => b64(c.certSig))).toContain(remaining.signature);
    call
      .mockResolvedValueOnce({ members: [bob] })
      .mockResolvedValueOnce(answer)
      .mockResolvedValueOnce(other);
    const { lookup } = await remote.beginPull(spaceId, new MemoryLocalStore());
    expect((await lookup.fetch(remaining.object.deviceId))?.author.userId).toBe(loser.userId);
    expect((await lookup.fetch(first.object.deviceId))?.author.userId).toBe(winner.userId);
    collision.mockRestore();
  },
);

it('keeps the original admissions across a contact rotation and restart', async () => {
  const { answer, trust, call, context, certificates, warn } = await setup();
  await trust.pin('contact', { ...bob, umkPub: keys.umk.publicKey });
  const other = { ...answer, ...bob, umkPub: b64(keys.umk.publicKey), devices: [shared, third] };
  const start = () =>
    createRemoteSync({ call }, trust, context, (warning) => {
      warn(warning);
    });
  call.mockResolvedValueOnce(other);
  await start().directory(bob.userId);
  const held = await certificates.read();
  expect(held).toHaveLength(2);
  const next = C.generateUserKeys();
  const rotation = {
    ...bob,
    oldUmkPub: keys.umk.publicKey,
    newUmkPub: next.umk.publicKey,
    newUekPub: next.uek.publicKey,
  };
  const sign = (key: typeof umk) => b64(C.signObject(C.umkRotationCodec, rotation, key.secretKey));
  const rotated = {
    ...other,
    umkPub: b64(next.umk.publicKey),
    rotations: [
      {
        object: {
          ...bob,
          oldUmkPub: other.umkPub,
          newUmkPub: b64(next.umk.publicKey),
          newUekPub: b64(next.uek.publicKey),
        },
        signatures: { old: sign(keys.umk), new: sign(next.umk) },
      },
    ],
    devices: held.map(({ cert }) => ({
      object: { ...cert, dskPub: b64(cert.dskPub) },
      signature: b64(C.signObject(C.deviceCertCodec, cert, next.umk.secretKey)),
    })),
  };
  call.mockResolvedValueOnce(rotated);
  const result = await start().directory(bob.userId);
  expect(result.rejected.filter((r) => r.kind === 'certificate' || r.kind === 'rotation')).toEqual(
    [],
  );
  expect(result.warnings).toContainEqual({ code: 'W1', ...bob });
  call
    .mockResolvedValueOnce({ members: [bob] })
    .mockResolvedValueOnce({ ...answer, devices: [] })
    .mockResolvedValueOnce(rotated);
  const { lookup } = await start().beginPull(spaceId, new MemoryLocalStore());
  for (const { cert, certSig } of held)
    expect((await lookup.fetch(cert.deviceId))?.certSig).toEqual(certSig);
  expect(await certificates.read()).toEqual(held);
});

it.each([true, false])(
  'EC-365 refuses a signed foreign ID (attacker first: %s)',
  async (attackerFirst) => {
    const { answer, trust, call, context, certificates, warn } = await setup();
    await trust.pin('contact', { ...bob, umkPub: keys.umk.publicKey });
    const other = { ...answer, ...bob, umkPub: b64(keys.umk.publicKey), devices: [forged, third] };
    const remote = createRemoteSync({ call }, trust, context, warn);
    for (const served of attackerFirst ? [other, answer] : [answer, other]) {
      call.mockResolvedValueOnce(served);
      const result = await remote.directory(served.userId);
      if (served === other) {
        expect(result.rejected).toContainEqual({
          kind: 'certificate',
          index: 0,
          reason: 'device_id_mismatch',
        });
        expect(result.certs.map((c) => c.cert.deviceId)).toEqual([third.object.deviceId]);
      }
    }
    expect((await certificates.read()).map((c) => c.cert.deviceId).sort()).toEqual(
      [first.object.deviceId, second.object.deviceId, third.object.deviceId].sort(),
    );
    call
      .mockResolvedValueOnce({ members: [bob] })
      .mockResolvedValueOnce(answer)
      .mockResolvedValueOnce(other);
    const { lookup } = await remote.beginPull(spaceId, new MemoryLocalStore());
    expect((await lookup.fetch(first.object.deviceId))?.author.userId).toBe(ownUser.userId);
    expect((await lookup.fetch(third.object.deviceId))?.author.userId).toBe(bob.userId);
  },
);

it.each([true, false])(
  'EC-365 fresh pull searches past a rejected foreign claim (attacker first: %s)',
  async (attackerFirst) => {
    const { answer, call } = await setup();
    const observer = { ...ownUser, userId: 'u_carol' };
    const trust = new MemoryTrustStore();
    await trust.pin('own', { ...observer, umkPub: C.generateUserKeys().umk.publicKey });
    await trust.pin('contact', { ...ownUser, umkPub: umk.publicKey });
    await trust.pin('contact', { ...bob, umkPub: keys.umk.publicKey });
    await trust.pinSpaceKind(spaceId, 'ledger');
    const certificates = new MemoryCertificateStore();
    const other = { ...answer, ...bob, umkPub: b64(keys.umk.publicKey), devices: [forged, third] };
    const served = attackerFirst ? [other, answer] : [answer, other];
    call
      .mockResolvedValueOnce({ members: served.map(({ userId }) => ({ userId })) })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(served[0])
      .mockResolvedValueOnce(served[1]);
    const remote = createRemoteSync(
      { call },
      trust,
      { ownUser: observer, certificates, openEvidence: async () => undefined },
      vi.fn(),
    );
    const { lookup } = await remote.beginPull(spaceId, new MemoryLocalStore());
    const key = C.generateSpaceKey();
    const header = {
      spaceId,
      recordId: spaceId.slice(0, -1) + '9',
      epoch: 0,
      version: 1,
      schemaVersion: 1,
      authorDeviceId: first.object.deviceId,
      devSeq: 1,
      prevHash: C.GENESIS_PREV_HASH,
    };
    const inner = {
      payload: { kind: 'transaction', amount: 1, currency: 'VND', occurredAt: 1 },
      deleted: false,
      seen: {},
      keyringHead: null,
    };
    const honest = await C.encryptRecord(header, inner, key, fixtures[0]!.store);
    const malicious = await C.encryptRecord(header, inner, key, fixtures[3]!.store);
    const verified = await authenticateEntry(honest, lookup);
    expect(verified).toMatchObject({ status: 'authenticated', ctx: { author: ownUser } });
    expect(await authenticateEntry(malicious, lookup)).toEqual({
      status: 'rejected',
      reason: 'bad_signature',
    });
    expect((await lookup.fetch(third.object.deviceId))?.author.userId).toBe(bob.userId);
    expect((await certificates.read()).map((c) => b64(c.certSig)).sort()).toEqual(
      [first.signature, second.signature, third.signature].sort(),
    );
  },
);
