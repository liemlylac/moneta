import * as C from '@moneta/crypto';
import { encodePushRecord } from '@moneta/protocol';
import { expect, it, vi } from 'vitest';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { applyEntries } from '../../src/sync/apply-records.js';
import { decodePage } from '../../src/sync/wire-pages.js';
import { enqueueSigned } from '../../src/sync/queue.js';
import { createRotations } from '../../src/client/rotations.js';
import { MemoryTrustStore } from '../../src/local/trust-store.js';
import { fromBase64url, toBase64url } from '@moneta/schema';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302499b000${String(n)}`;
async function person(name: string, n: number) {
  const user = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = C.generateUserKeys();
  const store = new C.MemoryKeyStore();
  const deviceId = id(n);
  const dskPub = C.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = C.signObject(C.uekBindingCodec, binding, umk.secretKey);
  const recipient = { ...binding, uekBindingSig, umkPub: umk.publicKey, trust: 'pinned' as const };
  const ctx = {
    cert,
    certSig: C.signObject(C.deviceCertCodec, cert, umk.secretKey),
    revocation: { user, devices: new Map() },
    author: { ...user, umkPub: umk.publicKey, trust: 'pinned' as const },
  };
  return { user, umk, uek, ctx, recipient, w: { store, deviceId, user } };
}

const spaceId = id(0);
async function setup(trigger: string) {
  const a = await person('alice', 1),
    b = await person('bob', 2),
    fresh = await person('bob', 3);
  const { deviceId, store: signer, user: self } = a.w;
  const counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
  const g = await C.buildGenesis(a.w, { spaceId, counters, seen: {} }, a.recipient);
  const view = {
    ...{ spaceId, seen: {}, recipients: [a.recipient, b.recipient] },
    ...{ counters: g.counters, state: g.state, ek: g.ek },
    parent: C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope),
  };
  const invite = await C.buildTransition(a.w, view, {
    adds: [{ ...b.user, role: trigger === 'role' ? 'member' : 'admin', history: 'all' }],
  });
  const store = new MemoryLocalStore(),
    trust = new MemoryTrustStore();
  const lookup = {
    held: async () => undefined,
    fetch: async (d: string) => (d === deviceId ? a.ctx : b.ctx),
  };
  const session = {
    ...{ store, lookup, self, spaceId, deviceId, signer, spaceKind: 'chat' as const },
    ownDevices: new Set([deviceId]),
    ...{ uekSecret: a.uek.secretKey, fullResync: true, now: 10 },
    isRevoked: () => false,
  };
  let seq = 0;
  const entries: C.Held[] = [];
  async function pull(records: C.RecordEnvelope[], refused: C.RecordEnvelope[] = []) {
    const stubs = refused.map((record) => {
      const stub = C.stubOf(record);
      const row = {
        ...stub,
        prevHash: toBase64url(stub.prevHash),
        nonce: toBase64url(stub.nonce),
        signature: toBase64url(stub.signature),
        ciphertextHash: toBase64url(stub.ciphertextHash),
        seq: ++seq,
        supersededAt: '2026-12-01T00:00:00.000Z',
      };
      entries.push({ stub, seq, author: record.authorDeviceId === deviceId ? self : b.user });
      return row;
    });
    const rows = records.map((record) => {
      const { deleted: _d, ...sent } = encodePushRecord(record, false);
      entries.push({ record, seq: ++seq, ctx: record.authorDeviceId === deviceId ? a.ctx : b.ctx });
      return { ...sent, seq, updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null };
    });
    const page = decodePage(
      { records: [...stubs, ...rows], nextSeq: seq, hasMore: false },
      spaceId,
    );
    return (await applyEntries({ ...session, entries: page.entries, cursor: seq })).replay;
  }
  let replay = await pull([...g.records, ...invite.records]);
  await store.transact(spaceId, (d) => {
    d.counters.set(deviceId, invite.counters);
  });
  const event = { ...b.user, recordId: id(6), epoch: 1 };
  const rotation = {
    ...b.user,
    oldUmkPub: b.umk.publicKey,
    newUmkPub: fresh.umk.publicKey,
    newUekPub: fresh.uek.publicKey,
  };
  const signed = {
    rotation,
    oldSig: C.signObject(C.umkRotationCodec, rotation, b.umk.secretKey),
    newSig: C.signObject(C.umkRotationCodec, rotation, fresh.umk.secretKey),
  };
  const devices = new Map<string, C.RevokedDevice>();
  if (trigger === 'retired' || trigger === 'compromised')
    devices.set(id(4), { reason: trigger, cutoffs: new Map() });
  const delivered: number[] = [];
  const flags = {
    ...{
      blocked: false,
      revoked: false,
      race: false,
      mismatch: false,
      backoff: false,
      unreceipted: false,
      refuseRole: false,
      pause: '',
    },
    rotated: trigger === 'umk_rotation',
  };
  async function applyCompetingEpoch(refused?: C.RecordEnvelope) {
    const rival = await C.buildTransition(
      b.w,
      {
        ...view,
        ...{
          parent: C.chainLinkOf(invite.records.at(-1) as C.RecordEnvelope),
          counters,
          state: invite.state,
          ek: invite.ek,
        },
        seen: { [deviceId]: invite.counters.devSeq },
      },
      {},
    );
    replay = await pull(rival.records, refused ? [refused] : []);
    return replay;
  }
  const ports: Parameters<typeof createRotations>[0] = {
    trust,
    reachable: () => true,
    beforeEnqueue: async () => {},
    snapshot: async () => {
      const binding = flags.rotated ? fresh.recipient : b.recipient;
      return {
        session: { ...session, isRevoked: () => flags.revoked },
        replay,
        entries,
        seen: entries.some((e) => 'record' in e && e.record.authorDeviceId === b.w.deviceId)
          ? { [b.w.deviceId]: 1 }
          : {},
        covered: { roleChanges: [], keyShares: [] },
        appliedAt: replay.history.size === 2 ? 0 : 10,
        periodicMs: trigger === 'periodic' ? 1 : 100,
        leaves: trigger === 'ask' ? [{ ...event, ...self }] : trigger === 'leave' ? [event] : [],
        roleChanges:
          trigger === 'role'
            ? [
                {
                  ...event,
                  authorDeviceId: deviceId,
                  role: 'admin',
                  verdict: { state: 'superseded', reason: 'not_covered' },
                },
              ]
            : [],
        ...(trigger === 'w4' ? { skippedTip: { recordId: id(7), epoch: 1, parent: null } } : {}),
        recipients: [
          { binding: a.recipient, recipient: a.recipient },
          {
            binding: flags.mismatch && flags.rotated ? b.recipient : binding,
            recipient: flags.blocked ? undefined : binding,
          },
        ],
        evidence: [
          { ...self, revocations: a.ctx.revocation, trustedRotations: [] },
          {
            ...b.user,
            revocations: { user: b.user, devices },
            trustedRotations: flags.rotated ? [signed] : [],
          },
        ],
      };
    },
    drain: async () => {
      const { queue } = await store.read(spaceId);
      if (flags.backoff) return false;
      if (flags.pause === 'persist' || (queue.length && flags.pause === 'enqueue'))
        throw new Error('kill');
      const pending = queue.filter(
        (q) => !entries.some((e) => 'record' in e && e.record.recordId === q.record.recordId),
      );
      const transitionBatches = new Map<string, typeof pending>();
      for (const queued of pending) {
        if (queued.batchId) {
          const batch = transitionBatches.get(queued.batchId) ?? [];
          batch.push(queued);
          transitionBatches.set(queued.batchId, batch);
        }
      }
      for (const [batchId, batch] of transitionBatches) {
        const transition = batch.find((q) => q.record.recordId === batchId);
        if (!transition || batch.some((q) => q.record.epoch !== transition.record.epoch))
          throw new Error('invalid_batch_epoch');
      }
      await store.transact(spaceId, (d) => {
        for (const [i, q] of d.queue.entries())
          if (!flags.unreceipted || q.record.recordId !== pending[0]?.record.recordId)
            q.receipt ??= {
              outcome:
                flags.refuseRole &&
                q.record.epoch === 1 &&
                pending.some((p) => p.record.recordId === q.record.recordId)
                  ? 'refused_stub'
                  : 'row',
              seq: invite.counters.devSeq + i + 1,
              reason: null,
            };
      });
      if (flags.race && pending.length) {
        flags.race = false;
        const parent = C.chainLinkOf(invite.records.at(-1) as C.RecordEnvelope);
        const rival = await C.buildTransition(
          b.w,
          {
            ...view,
            ...{ parent, counters, state: invite.state, ek: invite.ek },
            seen: { [deviceId]: invite.counters.devSeq },
          },
          {},
        );
        replay = await pull(rival.records);
      }
      const pendingIds = new Set(pending.map((q) => q.record.recordId));
      const receipted = (await store.read(spaceId)).queue.filter(
        (q) =>
          pendingIds.has(q.record.recordId) && q.receipt && q.receipt.outcome !== 'refused_stub',
      );
      if (flags.pause !== 'push' && receipted.length) {
        delivered.push(...receipted.map((q) => q.record.devSeq));
        replay = await pull(receipted.map((q) => q.record));
      }
      return !flags.backoff;
    },
  };
  return {
    ...{ ports, flags, session, trust, store, a, b, fresh, invite, delivered, applyCompetingEpoch },
    history: () => replay.history,
  };
}
it.each(['leave', 'periodic', 'role', 'retired', 'compromised', 'umk_rotation', 'w4'])(
  'rotates for %s',
  async (trigger) => {
    const { ports, session, trust, a, b, fresh, invite, history } = await setup(trigger);
    await createRotations(ports).prepareWrite(spaceId);
    expect(await trust.obligations()).toMatchObject([{ trigger, done: true, attempts: 1 }]);
    const tip = history().get(2) as C.AppliedEpoch;
    const bundle = tip.payload.sealed.find((r) => r.userId === b.user.userId);
    if (trigger === 'leave') {
      expect(bundle).toBeUndefined();
      await enqueueSigned(session, { close: true });
    }
    if (trigger === 'role') {
      expect(bundle?.role).toBe('admin');
      const queued = (await session.store.read(spaceId)).queue;
      const role = queued.find((q) => q.record.recordId !== tip.record.recordId);
      expect(role?.record.epoch).toBe(1);
      expect(role?.receipt?.outcome).toBe('row');
    }
    if (trigger === 'umk_rotation') {
      const open = (secret: Uint8Array) =>
        C.openKey(
          secret,
          C.spaceKeyInfo({ ...b.user, spaceId, epoch: 2 }),
          fromBase64url(bundle!.enc) as Uint8Array,
          fromBase64url(bundle!.ct) as Uint8Array,
        );
      expect(() => open(b.uek.secretKey)).toThrow();
      expect(open(fresh.uek.secretKey)).toHaveLength(65);
    }
    const [change] = await enqueueSigned(session, {
      payload: { kind: 'message', body: 'test', sentAt: 10 },
    });
    const verify = (key: Uint8Array) =>
      C.verifyRecord(change!.record, { ...a.ctx, keys: [key], canWrite: () => true });
    expect(verify(tip.bundle!.ek).status).toBe('verified');
    expect(() => verify(invite.ek)).toThrow();
  },
);
it.each(['persist', 'enqueue', 'push'])('restarts after %s', async (pause) => {
  const { ports, flags, trust, history, store, invite } = await setup('periodic');
  flags.pause = pause;
  const run = createRotations(ports).prepareWrite(spaceId);
  await expect(run).rejects.toThrow(pause === 'push' ? 'rotation_pending' : 'kill');
  expect(await trust.obligations()).toMatchObject([{ done: false }]);
  flags.pause = '';
  const runner = createRotations(ports);
  await Promise.all([runner.prepareWrite(spaceId), runner.prepareWrite(spaceId)]);
  expect(history().size).toBe(3);
  expect((await store.read(spaceId)).queue.map((q) => q.record.devSeq)).toEqual([
    invite.counters.devSeq + 1,
  ]);
});
it('rotates again for evidence learned during delivery', async () => {
  const { ports, flags, history } = await setup('periodic');
  flags.pause = 'push';
  await createRotations(ports).runObligations(spaceId);
  flags.rotated = true;
  flags.pause = '';
  await createRotations(ports).prepareWrite(spaceId);
  expect(history().size).toBe(4);
});
it('checks permissions and recipients before signing, hook before enqueue', async () => {
  const { ports, flags, a, store, trust } = await setup('role');
  const sign = vi.spyOn(a.w.store, 'sign');
  flags.blocked = true;
  const runner = createRotations(ports);
  await expect(runner.prepareWrite(spaceId)).rejects.toThrow('rotation_pending');
  flags.blocked = false;
  flags.revoked = true;
  await expect(runner.prepareWrite(spaceId)).rejects.toThrow('rotation_pending');
  expect(sign).not.toHaveBeenCalled();
  flags.revoked = false;
  ports.beforeEnqueue = async () => {
    throw new Error('hook');
  };
  await expect(runner.prepareWrite(spaceId)).rejects.toThrow('hook');
  expect((await store.read(spaceId)).queue).toEqual([]);
  expect(await trust.obligations()).toMatchObject([{ batchId: null, done: false }]);
});

it('redoes a lost race on the newly applied head', async () => {
  const { ports, flags, trust, history } = await setup('compromised');
  flags.race = true;
  await createRotations(ports).prepareWrite(spaceId);
  expect(history().get(2)?.record.authorDeviceId).toBe(id(2));
  expect(await trust.obligations()).toMatchObject([
    { done: true, attempts: 2, batchId: history().get(3)?.record.recordId },
  ]);
});
it('retries a refused transition only after a newly applied epoch, including after restart', async () => {
  const { ports, flags, trust, history, store, a, applyCompetingEpoch } =
    await setup('compromised');
  const sign = vi.spyOn(a.w.store, 'sign');
  flags.pause = 'push';
  await createRotations(ports).runObligations(spaceId);
  const [first] = await trust.obligations();
  const firstBatch = (await store.read(spaceId)).queue.find(
    (q) => q.record.recordId === first?.batchId,
  );
  expect(firstBatch).toBeDefined();
  await store.transact(spaceId, (d) => {
    const refused = d.queue.find((q) => q.record.recordId === first?.batchId);
    if (refused) refused.receipt = { outcome: 'refused_stub', seq: 3, reason: null };
  });
  await trust.updateObligation(first!.id, () => ({ attempts: 2 }));
  const signedBeforeSameEpochRetry = sign.mock.calls.length;
  await createRotations(ports).runObligations(spaceId);
  expect(sign).toHaveBeenCalledTimes(signedBeforeSameEpochRetry);
  expect(history().size).toBe(2);

  const rivalReplay = await applyCompetingEpoch(firstBatch!.record);
  expect(rivalReplay.history.size).toBe(3);
  expect([...rivalReplay.history.values()].at(-1)?.state.epoch).toBe(2);
  expect(firstBatch?.record.epoch).toBe(2);
  flags.pause = '';
  let retriedEpoch: number | undefined;
  ports.beforeEnqueue = async (_item, batch) => {
    retriedEpoch = batch.records.at(-1)?.epoch;
    throw new Error('retry-built');
  };
  await expect(createRotations(ports).runObligations(spaceId)).rejects.toThrow('retry-built');
  expect(retriedEpoch).toBe(3);
  expect(history().size).toBe(3);
  expect(await trust.obligations()).toMatchObject([{ done: false, attempts: 2 }]);
});
it('shows an own leave to ask another admin without signing', async () => {
  const { ports, store } = await setup('ask');
  const runner = createRotations(ports);
  expect(await runner.askAdmin(spaceId)).toMatchObject([{ actor: 'ask_admin', action: 'remove' }]);
  await runner.prepareWrite(spaceId);
  expect((await store.read(spaceId)).queue).toEqual([]);
});

it('serializes separate runners sharing one store', async () => {
  const { ports, history, store, invite } = await setup('periodic');
  await Promise.all([
    createRotations(ports).prepareWrite(spaceId),
    createRotations(ports).prepareWrite(spaceId),
  ]);
  expect(history().size).toBe(3);
  expect((await store.read(spaceId)).queue.map((q) => q.record.devSeq)).toEqual([
    invite.counters.devSeq + 1,
  ]);
});
it('blocks another refusal retry at the same applied epoch after restart', async () => {
  const { ports, flags, history, store, trust, a } = await setup('periodic');
  const sign = vi.spyOn(a.w.store, 'sign');
  flags.pause = 'push';
  await createRotations(ports).runObligations(spaceId);
  const [obligation] = await trust.obligations();
  const [queued] = (await store.read(spaceId)).queue;
  await store.transact(spaceId, (d) => {
    d.queue[0]!.receipt = { outcome: 'refused_stub', seq: 3, reason: null };
  });
  await trust.updateObligation(obligation!.id, () => ({ attempts: 2 }));
  const signedBeforeRestart = sign.mock.calls.length;
  await createRotations(ports).runObligations(spaceId);
  expect(sign).toHaveBeenCalledTimes(signedBeforeRestart);
  expect(history().size).toBe(2);
  expect((await store.read(spaceId)).queue[0]?.record.recordId).toBe(queued!.record.recordId);
});
it('drains older queued records before constructing a rotation', async () => {
  const { ports, flags, a, session, store, delivered } = await setup('periodic');
  await enqueueSigned(session, { payload: { kind: 'message', body: 'older', sentAt: 10 } });
  const older = (await store.read(spaceId)).queue[0]!.record;
  await store.transact(spaceId, (d) => {
    d.queue[0]!.receipt = { outcome: 'row', seq: 3, reason: null };
  });
  const sign = vi.spyOn(a.w.store, 'sign');
  flags.backoff = true;
  await createRotations(ports).runObligations(spaceId);
  expect(sign).not.toHaveBeenCalled();
  expect((await store.read(spaceId)).queue[0]?.receipt?.outcome).toBe('row');
  flags.backoff = false;
  await createRotations(ports).runObligations(spaceId);
  expect(delivered).toEqual([older.devSeq, older.devSeq + 1]);
  expect(sign).toHaveBeenCalled();
});
it('waits for an older record receipt before signing, then resumes in chain order', async () => {
  const { ports, flags, a, session, store, delivered } = await setup('periodic');
  await enqueueSigned(session, { payload: { kind: 'message', body: 'older', sentAt: 10 } });
  const older = (await store.read(spaceId)).queue[0]!.record;
  const sign = vi.spyOn(a.w.store, 'sign');
  flags.unreceipted = true;
  await createRotations(ports).runObligations(spaceId);
  expect(sign).not.toHaveBeenCalled();
  expect((await store.read(spaceId)).queue[0]?.receipt).toBeNull();
  expect((await store.read(spaceId)).queue).toHaveLength(1);

  flags.unreceipted = false;
  await createRotations(ports).runObligations(spaceId);
  expect(delivered).toEqual([older.devSeq, older.devSeq + 1]);
  expect(sign).toHaveBeenCalled();
  expect((await store.read(spaceId)).queue).toHaveLength(2);
});
it('does not enqueue a role transition when the standalone role record is refused', async () => {
  const { ports, flags, trust, store } = await setup('role');
  flags.refuseRole = true;
  await createRotations(ports).runObligations(spaceId);
  expect(await trust.obligations()).toMatchObject([{ done: false, batchId: expect.any(String) }]);
  const queued = (await store.read(spaceId)).queue;
  expect(queued).toHaveLength(1);
  expect(queued[0]?.batchId).toBe(queued[0]?.record.recordId);
  expect(queued[0]?.receipt?.outcome).toBe('refused_stub');
});
it('rejects stale signed binding keys before signing', async () => {
  const { ports, flags, a, store } = await setup('umk_rotation');
  const sign = vi.spyOn(a.w.store, 'sign');
  flags.mismatch = true;
  await createRotations(ports).runObligations(spaceId);
  expect(sign).not.toHaveBeenCalled();
  expect((await store.read(spaceId)).queue).toEqual([]);
});
