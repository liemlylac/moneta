import type { Pin, RecordEnvelope, SignedRevocation, SignedRotation } from '@moneta/crypto';
import { describe, expect, it } from 'vitest';
import type { Obligation, ServerPin, TrustStore } from './trust-store.js';

export interface TrustStoreUnderTest {
  store: TrustStore;
  reopen: () => Promise<TrustStore>; // the same durable data through a new instance
}

const SPACE = '01938c2a-0000-7000-8000-0000000000e1';
const DEVICE = '01938c2a-0000-7000-8000-000000000001';
const user = { userId: 'u_abc', serverName: 'a.example' };
const bytes = (fill: number, length = 32) => new Uint8Array(length).fill(fill);
const pin = (fill: number): Pin => ({ ...user, umkPub: bytes(fill) });
const server = (fill: number): ServerPin => ({
  ...{ serverName: 'a.example', serverKey: bytes(fill), discovery: '{}' },
});
const copy: RecordEnvelope = {
  ...{ spaceId: SPACE, recordId: SPACE, epoch: 0, schemaVersion: 1, format: 1, version: 1 },
  ...{ authorDeviceId: DEVICE, devSeq: 1, prevHash: bytes(0) },
  ...{ nonce: bytes(2, 24), ciphertext: bytes(3, 272), signature: bytes(4, 64) },
};
const revocation = (devSeq: number): SignedRevocation => ({
  revocation: {
    ...user,
    ...{ deviceId: DEVICE, reason: 'retired', revokedAt: 1 },
    cutoffs: [{ spaceId: SPACE, devSeq }],
  },
  signature: bytes(devSeq, 64),
});
const rotation: SignedRotation = {
  rotation: { ...user, oldUmkPub: bytes(1), newUmkPub: bytes(2), newUekPub: bytes(3) },
  ...{ oldSig: bytes(4, 64), newSig: bytes(5, 64) },
};
const obligation: Obligation = {
  ...{ id: 'e1:leave:d1', spaceId: SPACE, trigger: 'leave', action: 'remove' },
  ...{ subjectUser: user, observedEpoch: 3, attempts: 0, batchId: null },
  ...{ done: false, dismissed: false },
};

async function fill(store: TrustStore): Promise<void> {
  await store.pin('contact', pin(1));
  await store.pin('own', pin(2));
  await store.addEvidence(copy);
  for (const signed of [revocation(5), revocation(5), revocation(2)])
    await store.addRevocation(signed);
  await store.addRotation(rotation);
  await store.pinSpaceKind(SPACE, 'ledger');
  await store.pinServer(server(1));
  await store.addObligation(obligation);
}

async function snapshot(store: TrustStore) {
  return {
    pins: [await store.getPin('contact', user), await store.getPin('own', user)],
    signed: await store.signed(),
    kind: await store.spaceKind(SPACE),
    server: await store.serverPin('a.example'),
    obligations: await store.obligations(),
  };
}
const nothing = {
  ...{
    pins: [undefined, undefined],
    signed: { evidence: [], revocations: [], rotations: [] },
    kind: undefined,
  },
  ...{ server: undefined, obligations: [] },
};
const full = {
  pins: [pin(1), pin(2)],
  signed: { evidence: [copy], revocations: [revocation(5), revocation(2)], rotations: [rotation] },
  ...{ kind: 'ledger', server: server(1), obligations: [obligation] },
};

export function trustStoreConformance(
  name: string,
  create: () => Promise<TrustStoreUnderTest>,
): void {
  describe(`TrustStore conformance: ${name}`, () => {
    it('keeps everything across reopen, revocations add-only', async () => {
      const { store, reopen } = await create();
      await fill(store);
      expect(await snapshot(await reopen())).toEqual(full);
    });

    it('changes pins and space kinds only explicitly', async () => {
      const { store } = await create();
      await fill(store);
      await expect(store.pin('contact', pin(1))).resolves.toBe('match');
      await expect(store.pin('contact', pin(9))).resolves.toBe('changed');
      await expect(store.pinSpaceKind(SPACE, 'ledger')).resolves.toBe('match');
      await expect(store.pinSpaceKind(SPACE, 'chat')).resolves.toBe('conflict');
      await expect(store.pinServer(server(1))).resolves.toBe('match');
      await expect(store.pinServer(server(9))).resolves.toBe('changed');
      await expect(store.pinServer({ ...server(1), discovery: 'x' })).resolves.toBe('changed');
      await expect(store.repin('contact', bytes(9), pin(9))).rejects.toThrow('pin_mismatch');
      expect(await snapshot(store)).toEqual(full);
      await store.repin('contact', bytes(1), pin(9));
      await store.replaceServerPin(server(9));
      expect(await store.getPin('contact', user)).toEqual(pin(9));
      expect(await store.getPin('own', user)).toEqual(pin(2));
      expect(await store.serverPin('a.example')).toEqual(server(9));
    });

    it('does not share byte arrays with callers', async () => {
      const { store } = await create();
      const mine = pin(1);
      await store.pin('contact', mine);
      mine.umkPub.fill(0xff);
      (await store.getPin('contact', user))?.umkPub.fill(0xff);
      await store.addEvidence(copy);
      (await store.signed()).evidence[0]?.signature.fill(0xff);
      expect(await store.getPin('contact', user)).toEqual(pin(1));
      expect((await store.signed()).evidence).toEqual([copy]);
    });

    it('updates obligations atomically and keeps done ones', async () => {
      const { store, reopen } = await create();
      await store.addObligation(obligation);
      const bump = () =>
        store.updateObligation(obligation.id, (o) => ({ attempts: o.attempts + 1 }));
      await Promise.all([bump(), bump(), bump()]);
      await store.updateObligation(obligation.id, () => ({ done: true, batchId: 'b1' }));
      await expect(store.addObligation(obligation)).resolves.toBe(false);
      for (const patch of [{ done: false }, { spaceId: DEVICE }, { attempts: -1 }])
        await expect(store.updateObligation(obligation.id, () => patch)).rejects.toThrow();
      await store.updateObligation(obligation.id, () => ({ dismissed: true }));
      const undo = store.updateObligation(obligation.id, () => ({ dismissed: false }));
      await expect(undo).rejects.toThrow('regression');
      await expect(store.updateObligation('none', () => ({}))).rejects.toThrow('unknown');
      const held = { ...obligation, attempts: 3, batchId: 'b1', done: true, dismissed: true };
      expect(await (await reopen()).obligations()).toEqual([held]);
    });

    it('wipeUser keeps server pins; forgetServer and wipe remove them', async () => {
      const { store, reopen } = await create();
      await fill(store);
      await store.wipeUser();
      expect(await snapshot(await reopen())).toEqual({ ...nothing, server: server(1) });
      await store.forgetServer('a.example');
      expect(await snapshot(store)).toEqual(nothing);
      await fill(store);
      await store.wipe();
      expect(await snapshot(await reopen())).toEqual(nothing);
    });
  });
}
