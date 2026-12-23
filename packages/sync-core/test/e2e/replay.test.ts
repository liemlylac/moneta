import * as C from '@moneta/crypto';
import { expect, it } from 'vitest';
import { authenticateEntry } from '../../src/local/authorship.js';
import { replaySpace } from '../../src/sync/replay.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302199a000${String(n)}`;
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

it('invites a peer through a server that only stores records, then keeps both views', async () => {
  const [alice, carol] = await Promise.all([person('alice', 1), person('carol', 2)]);
  const spaceId = id(0);
  const counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
  const g = await C.buildGenesis(alice.w, { spaceId, counters, seen: {} }, alice.recipient);
  const view = {
    ...{ spaceId, seen: {}, recipients: [alice.recipient, carol.recipient] },
    ...{ counters: g.counters, state: g.state, ek: g.ek },
    parent: C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope),
  };
  const adds = [{ ...carol.user, role: 'member' as const, history: 'from-join' as const }];
  const invite = await C.buildTransition(alice.w, view, { adds });
  const server = [...g.records, ...invite.records].map((record, seq) => ({ seq, record }));

  const known = () => Promise.resolve(alice.ctx);
  const entries = await Promise.all(
    server.map(async ({ seq, record }) => {
      const result = await authenticateEntry(record, { held: known, fetch: known });
      if (result.status !== 'authenticated') throw new Error(result.status);
      return { seq, record, ctx: result.ctx };
    }),
  );
  const replay = (p: typeof alice) =>
    replaySpace({
      ...{ spaceId, entries, self: p.user, uekSecret: p.uek.secretKey },
      ...{ ownDevices: new Set([p.w.deviceId]), isRevokedAbove: () => false, fullResync: true },
      serverMembers: [alice.user, carol.user],
    });
  const [creator, peer] = [replay(alice), replay(carol)];
  expect([...creator.history.keys(), ...peer.history.keys()]).toEqual([0, 1, 1]);
  expect(peer.pins.get(1)).toEqual(creator.pins.get(1));
  expect(peer.history.get(1)?.state).toEqual(creator.history.get(1)?.state);
  expect([...creator.warnings, ...peer.warnings]).toEqual([]);
});
