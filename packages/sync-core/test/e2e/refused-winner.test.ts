import * as C from '@moneta/crypto';
import { encodePushRecord } from '@moneta/protocol';
import { expect, it } from 'vitest';
import { MemoryCertificateStore } from '../../src/local/certificate-store.js';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { pullLoop } from '../../src/sync/pull.js';
import { MemoryDerivedStore } from '../../src/sync/projection.js';
import { MemoryTrustStore } from '../../src/local/trust-store.js';
import { decodePage } from '../../src/sync/wire-pages.js';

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
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}

it('EC-346 rejudges a member deletion when the deferred epoch becomes applicable', async () => {
  const [alice, bob, carol] = await Promise.all([
    person('alice', 1),
    person('bob', 2),
    person('carol', 3),
  ]);
  const spaceId = id(0);
  const counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
  const g = await C.buildGenesis(alice.w, { spaceId, counters, seen: {} }, alice.recipient);
  const people = [alice, bob, carol];
  const view = ({ records, state, ek, counters }: C.BuiltTransition) => ({
    spaceId,
    seen: {},
    recipients: people.map((p) => p.recipient),
    state,
    ek,
    counters,
    parent: C.chainLinkOf(records.at(-1) as C.RecordEnvelope),
  });
  const adds = [bob, carol].map((p) => ({
    ...p.user,
    role: 'member' as const,
    history: 'from-join' as const,
  }));
  const invite = await C.buildTransition(alice.w, view(g), { adds });
  const remove = await C.buildTransition(alice.w, view(invite), { removes: [carol.user] });
  const epoch = remove.records.at(-1) as C.RecordEnvelope;
  const { recordId } = epoch;
  const header = {
    spaceId,
    recordId,
    epoch: 1,
    version: 2,
    schemaVersion: 1,
    authorDeviceId: bob.w.deviceId,
    devSeq: 1,
    prevHash: counters.prevHash,
  };
  const inner = {
    payload: null,
    deleted: true,
    seen: {},
    keyringHead: C.keyringHeadOf(view(invite).parent),
  };
  const deletion = await C.encryptRecord(header, inner, invite.ek, bob.w.store);

  async function run(early: boolean) {
    const trust = new MemoryTrustStore();
    for (const p of people)
      await trust.pin(p === alice ? 'own' : 'contact', { ...p.user, umkPub: p.ctx.author.umkPub });
    await trust.pinSpaceKind(spaceId, 'ledger');
    const store = new MemoryLocalStore();
    const rest = remove.records.slice(0, -1);
    const pages = [
      [...g.records, ...invite.records, epoch],
      early ? [deletion] : rest,
      early ? rest : [deletion],
    ];
    let seq = 0;
    const pull = async () => {
      const data = await store.read(spaceId);
      if (pages.length === 2 || (early && pages.length === 1))
        expect(data.deferred.map((d) => d.record)).toContainEqual(epoch);
      if (pages.length === 1)
        expect(data.winners.get(recordId)?.record).toEqual(early ? deletion : epoch);
      const page = pages.shift();
      if (!page) throw new Error('unexpected full pass');
      const records = page.map((record) => {
        const { deleted: _deleted, ...row } = encodePushRecord(record, false);
        return { ...row, seq: ++seq, updatedAt: new Date(0).toISOString(), deletedAt: null };
      });
      return decodePage({ records, nextSeq: seq, hasMore: pages.length > 0 }, spaceId);
    };
    const certificates = new MemoryCertificateStore();
    const lookup = {
      held: async () => undefined,
      async fetch(id: string) {
        const ctx = people.find((p) => p.w.deviceId === id)?.ctx;
        if (ctx)
          await certificates.save([
            { cert: ctx.cert, certSig: ctx.certSig, umkPub: ctx.author.umkPub },
          ]);
        return ctx;
      },
    };
    const noop = () => undefined;
    await pullLoop({
      spaceId,
      trust,
      store,
      views: new MemoryDerivedStore(),
      self: alice.user,
      ownDevices: new Set([alice.w.deviceId]),
      uekSecret: alice.uek.secretKey,
      certificates,
      openEvidence: async () => undefined,
      begin: async () => ({ spaceKind: 'ledger', serverMembers: undefined, lookup, pull }),
      now: () => 1,
      progress: noop,
      warn: noop,
      rejected: noop,
    });
    const data = await store.read(spaceId);
    return {
      winner: data.winners.get(recordId)?.record.version,
      guard: data.versions.get(recordId),
      deferred: data.deferred.length,
      rejected: [...data.rejected.values()].map((r) => r.reason),
      head: data.appliedHeads.get(2),
    };
  }
  const [early, late] = await Promise.all([run(true), run(false)]);
  expect(late).toEqual({
    winner: 1,
    guard: { version: 1, authorDeviceId: alice.w.deviceId },
    deferred: 0,
    rejected: ['bad_payload'],
    head: C.keyringHeadOf(C.chainLinkOf(epoch)),
  });
  expect(early).toEqual(late);
});
