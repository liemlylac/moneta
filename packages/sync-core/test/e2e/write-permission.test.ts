import * as C from '@moneta/crypto';
import { expect, it, vi } from 'vitest';
import { authenticateEntry } from '../../src/local/authorship.js';
import { replayWithFormatHold, writeIfAllowed } from '../../src/sync/write-permission.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302399b000${String(n)}`;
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

it('stops a peer signing under a stale key once the server delivers the removal', async () => {
  const [alice, carol, mallory] = await Promise.all([
    person('alice', 1),
    person('carol', 2),
    person('mallory', 3),
  ]);
  const spaceId = id(0);
  const counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
  const g = await C.buildGenesis(alice.w, { spaceId, counters, seen: {} }, alice.recipient);
  const view = (b: C.BuiltTransition) => ({
    ...{ spaceId, seen: {}, recipients: [alice.recipient, carol.recipient, mallory.recipient] },
    ...{ counters: b.counters, state: b.state, ek: b.ek },
    parent: C.chainLinkOf(b.records.at(-1) as C.RecordEnvelope),
  });
  const member = (p: typeof alice) => ({
    ...p.user,
    role: 'member' as const,
    history: 'from-join' as const,
  });
  const invite = await C.buildTransition(alice.w, view(g), {
    adds: [member(carol), member(mallory)],
  });
  const remove = await C.buildTransition(alice.w, view(invite), { removes: [mallory.user] });
  const server = [...g.records, ...invite.records, ...remove.records];

  const known = () => Promise.resolve(alice.ctx);
  const pull = (records: C.RecordEnvelope[]) =>
    Promise.all(
      records.map(async (record, seq) => {
        const result = await authenticateEntry(record, { held: known, fetch: known });
        if (result.status !== 'authenticated') throw new Error(result.status);
        return { seq, record, ctx: result.ctx };
      }),
    );
  const sign = vi.fn(() => Promise.resolve('sealed'));
  const write = async (records: C.RecordEnvelope[], epoch: number) => {
    const entries = await pull(records);
    const replay = replayWithFormatHold({
      ...{ spaceId, entries, self: carol.user, uekSecret: carol.uek.secretKey },
      ...{ ownDevices: new Set([carol.w.deviceId]), isRevokedAbove: () => false },
      fullResync: true,
    });
    const own = { spaceId, entries, replay, self: carol.user, deviceId: carol.w.deviceId };
    return writeIfAllowed({ ...own, epoch, isRevoked: () => false }, sign);
  };

  const before = server.slice(0, g.records.length + invite.records.length);
  expect((await write(before, 1)).status).toBe('written');
  const hidden = await write([...before, server.at(-1) as C.RecordEnvelope], 1);
  expect(hidden.decision.blocks.map((b) => b.code)).toEqual(['W5b']);
  const delivered = await write(server, 1);
  expect(delivered.decision.blocks.map((b) => b.code)).toEqual(['stale_epoch']);
  expect((await write(server, 2)).status).toBe('written');
  expect(sign).toHaveBeenCalledTimes(2);
});
