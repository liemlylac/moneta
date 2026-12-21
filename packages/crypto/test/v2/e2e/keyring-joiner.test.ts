import { expect, it } from 'vitest';
import { publicKeyFromJwk } from '../../../src/v2/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../../src/v2/identity.js';
import { uekBindingCodec, type UserRef } from '../../../src/v2/identity.js';
import { admitJoiner } from '../../../src/v2/keyring-joiner.js';
import type { HeldRow } from '../../../src/v2/keyring-replay.js';
import * as W from '../../../src/v2/keyring-writer.js';
import * as R from '../../../src/v2/records.js';
import { MemoryKeyStore } from '../../../src/v2/testing/memory-keystore.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000e03';
async function device(name: string, n: number) {
  const user: UserRef = { userId: `u_${name}`, serverName: 'a.example' };
  const store = new MemoryKeyStore();
  const deviceId = `01890a5d-ac96-774b-bcce-b3020000000${String(n)}`;
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const { uek, umk } = generateUserKeys();
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = signObject(uekBindingCodec, binding, umk.secretKey);
  const trust = 'pinned' as const;
  const recipient = { ...binding, uekBindingSig, umkPub: umk.publicKey, trust };
  const certSig = signObject(deviceCertCodec, cert, umk.secretKey);
  const ctx = { cert, certSig, author: { ...user, umkPub: umk.publicKey, trust } };
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}
type D = Awaited<ReturnType<typeof device>>;
const add = (d: D, role: W.Add['role'], h: W.Add['history']) => ({ ...d.user, role, history: h });
const all = await Promise.all('alice bob carol'.split(' ').map((n, i) => device(n, i + 1)));
const [alice, bob, carol] = all as [D, D, D];

const server: HeldRow[] = [];
const push = (b: { records: R.RecordEnvelope[] }, by: D) => {
  for (const record of b.records) server.push({ seq: server.length + 1, record, ctx: by.ctx });
};
const view = (b: W.BuiltTransition, counters = b.counters): W.KeyringView => {
  const parent = R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope);
  const recipients = all.map((d) => d.recipient);
  return { spaceId: SPACE, seen: {}, recipients, counters, state: b.state, parent, ek: b.ek };
};
it("Carol's from-join invite loses to Bob's rotation; Alice re-adds her; Carol sees nothing older", async () => {
  const start = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
  const space = { spaceId: SPACE, counters: start, seen: {} };
  const g = await W.buildGenesis(alice.w, space, alice.recipient);
  const t1 = await W.buildTransition(alice.w, view(g), { adds: [add(bob, 'admin', 'all')] });
  push(g, alice);
  push(t1, alice);

  // Both write on epoch 1 before seeing the other; the server stores Bob's rotation first.
  const invite = { adds: [add(carol, 'member', 'from-join')] };
  const rotation = await W.buildTransition(bob.w, view(t1, start), {});
  const lost = await W.buildTransition(alice.w, view(t1), invite);
  push(rotation, bob);
  push(lost, alice);

  const asCarol = (fullResync: boolean) =>
    admitJoiner({
      ...{ spaceId: SPACE, entries: server, self: carol.user, uekSecret: carol.uek.secretKey },
      ...{ ownDevices: new Set([carol.w.deviceId]), isRevokedAbove: () => false, fullResync },
    });
  const waiting = asCarol(false);
  expect([waiting.chain, waiting.warnings]).toEqual([[], []]);
  const w21 = asCarol(true).warnings.map((w) => [w.code, ...w.deviceIds]);
  expect(w21).toEqual([['W21', alice.w.deviceId, bob.w.deviceId]]);

  // Alice pulls, applies Bob's rotation, and re-adds Carol on top of it; its batch arrives late.
  const redo = await W.buildTransition(alice.w, view(rotation, lost.counters), invite);
  push({ records: redo.records.slice(-1) }, alice);
  expect(asCarol(true).warnings.map((w) => w.code)).toEqual(['W5']);
  push({ records: redo.records.slice(0, -1) }, alice);
  const admitted = asCarol(true);
  expect([admitted.chain.map((c) => c.state), admitted.warnings]).toEqual([[redo.state], []]);
  const keys = admitted.chain.flatMap((c) => (c.bundle ? Object.values(c.bundle) : []));
  expect(keys).toEqual([redo.ek]);
  const older = server.filter((h) => h.record.epoch < 3);
  expect(older).toHaveLength(10);
  for (const { record, ctx } of older) {
    const read = () => R.verifyRecord(record, { ...ctx, canWrite: () => true, keys });
    expect(read).toThrow(R.RecordError);
  }
});
