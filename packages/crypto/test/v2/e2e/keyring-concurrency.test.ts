import { expect, it } from 'vitest';
import { publicKeyFromJwk } from '../../../src/v2/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../../src/v2/identity.js';
import { uekBindingCodec, type UserRef } from '../../../src/v2/identity.js';
import type * as K from '../../../src/v2/keyring.js';
import * as W from '../../../src/v2/keyring-writer.js';
import { replayKeyring, type Held } from '../../../src/v2/keyring-replay.js';
import * as R from '../../../src/v2/records.js';
import { MemoryKeyStore } from '../../../src/v2/testing/memory-keystore.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000e02';
async function device(name: string, n: number, keys = generateUserKeys()) {
  const user: UserRef = { userId: `u_${name}`, serverName: 'a.example' };
  const store = new MemoryKeyStore();
  const deviceId = `01890a5d-ac96-774b-bcce-b3020000000${String(n)}`;
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const { uek, umk } = keys;
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = signObject(uekBindingCodec, binding, umk.secretKey);
  const trust = 'pinned' as const;
  const recipient = { ...binding, uekBindingSig, umkPub: umk.publicKey, trust };
  const certSig = signObject(deviceCertCodec, cert, umk.secretKey);
  const ctx = { cert, certSig, author: { ...user, umkPub: umk.publicKey, trust } };
  return { user, keys, ctx, recipient, w: { store, deviceId, user } };
}
type D = Awaited<ReturnType<typeof device>>;
const all = await Promise.all('alice bob carol dave'.split(' ').map((n, i) => device(n, i + 1)));
const [alice, bob, carol, dave] = all as [D, D, D, D];
const aliceFresh = await device('alice', 5, alice.keys);
const recipients = all.map((d) => d.recipient);

const server: Held[] = [];
const push = (b: { records: R.RecordEnvelope[] }, by: D) => {
  for (const record of b.records) server.push({ seq: server.length + 1, record, ctx: by.ctx });
};
const view = (b: W.BuiltTransition, counters = b.counters): W.KeyringView => {
  const parent = R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope);
  return { spaceId: SPACE, seen: {}, recipients, counters, state: b.state, parent, ek: b.ek };
};

it('Alice and Bob race into epoch 2: Carol and a fresh device of Alice both apply the lower seq', async () => {
  const start = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
  const space = { spaceId: SPACE, counters: start, seen: {} };
  const g = await W.buildGenesis(alice.w, space, alice.recipient);
  const member = (d: D, role: K.Role) => ({ ...d.user, role, history: 'all' as const });
  const bobCarol = { adds: [member(bob, 'admin'), member(carol, 'member')] };
  const t1 = await W.buildTransition(alice.w, view(g), bobCarol);
  push(g, alice);
  push(t1, alice);

  // Both wrote on epoch 1 before seeing the other; the server stores Bob's batch first.
  const bobs = await W.buildTransition(bob.w, view(t1, start), {});
  const alices = await W.buildTransition(alice.w, view(t1), { adds: [member(dave, 'member')] });
  push(bobs, bob);
  push(alices, alice);

  // Carol's `all` history: EK_0 reaches her through a key_share (P1b-09), given here directly.
  const knownKeys = new Map([[0, { ek: g.ek, hk: g.hk }]]);
  const replayAs = (d: D, own: D[]) =>
    replayKeyring({
      ...{ spaceId: SPACE, entries: server, self: d.user, uekSecret: d.keys.uek.secretKey },
      ...{ ownDevices: new Set(own.map((o) => o.w.deviceId)), knownKeys },
      ...{ isRevokedAbove: () => false, fullResync: true },
    });
  for (const reader of [replayAs(carol, [carol]), replayAs(aliceFresh, [alice, aliceFresh])]) {
    const chain = [g, t1, bobs].map((b) => b.records.at(-1)?.recordId);
    expect(reader.chain.map((c) => c.record.recordId)).toEqual(chain);
    expect(reader.chain.at(-1)?.state).toEqual(bobs.state);
    const states = alices.records.map((r) => reader.records.get(`${r.recordId}/1`)?.state);
    expect(states).toEqual(['superseded', 'superseded', 'superseded']);
    expect(reader.warnings).toEqual([]);
  }
});
