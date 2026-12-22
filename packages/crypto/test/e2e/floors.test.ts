import { v7 as uuidv7 } from 'uuid';
import { expect, it } from 'vitest';
import { publicKeyFromJwk } from '../../src/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../src/identity.js';
import { uekBindingCodec, type UserRef } from '../../src/identity.js';
import { completeFloors, purgeFloors, seenFor, type HeldEntry } from '../../src/integrity.js';
import type * as K from '../../src/keyring.js';
import * as W from '../../src/keyring-writer.js';
import { admitJoiner } from '../../src/keyring-joiner.js';
import { replayKeyring, type Held, type HeldRow } from '../../src/keyring-replay.js';
import * as R from '../../src/records.js';
import { MemoryKeyStore } from '../../src/testing/memory-keystore.js';
import { writeBlocks } from '../../src/write-rules.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000e36';
async function device(name: string, n: number) {
  const user: UserRef = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = generateUserKeys();
  const store = new MemoryKeyStore();
  const deviceId = `01890a5d-ac96-774b-bcce-b3020000000${String(n)}`;
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = signObject(uekBindingCodec, binding, umk.secretKey);
  const trust = 'pinned' as const;
  const recipient = { ...binding, uekBindingSig, umkPub: umk.publicKey, trust };
  const certSig = signObject(deviceCertCodec, cert, umk.secretKey);
  const ctx = { cert, certSig, author: { ...user, umkPub: umk.publicKey, trust } };
  const counters: W.Counters = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
  return { user, uek, ctx, recipient, w: { store, deviceId, user }, counters };
}
type D = Awaited<ReturnType<typeof device>>;
const all = await Promise.all('alice bob carol dave'.split(' ').map((n, i) => device(n, i + 1)));
const [alice, bob, carol, dave] = all as [D, D, D, D];
const recipients = all.map((d) => d.recipient);

const server: HeldRow[] = [];
const purged = new Set<HeldRow>();
const accounted = (): HeldEntry[] =>
  server.map((r) => ({ link: R.chainLinkOf(r.record), stub: false }));
const seen = () => seenFor(accounted(), () => false);
function push(b: W.Built, by: D) {
  by.counters = b.counters;
  return b.records.map((record) => {
    const row = { seq: server.length + 1, record, ctx: by.ctx };
    server.push(row);
    return row;
  });
}
type Tip = { built: W.BuiltTransition; parent: R.ChainLink };
const tipOf = (built: W.BuiltTransition): Tip => ({
  built,
  parent: R.chainLinkOf(built.records.at(-1) as R.RecordEnvelope),
});
const view = ({ built, parent }: Tip, by: D): W.KeyringView => ({
  ...{ spaceId: SPACE, seen: seen(), recipients, counters: by.counters },
  ...{ state: built.state, parent, ek: built.ek },
});
async function write(by: D, tip: Tip, payload: unknown) {
  const epoch = tip.built.epoch;
  const header = { spaceId: SPACE, recordId: uuidv7(), epoch, schemaVersion: 1, version: 1 };
  const own = {
    authorDeviceId: by.w.deviceId,
    devSeq: by.counters.devSeq + 1,
    prevHash: by.counters.prevHash,
  };
  const inner = { payload, deleted: false, seen: seen(), keyringHead: R.keyringHeadOf(tip.parent) };
  const record = await R.encryptRecord({ ...header, ...own }, inner, tip.built.ek, by.w.store);
  const link = R.chainLinkOf(record);
  const prevHash = R.recordHash(link, link.nonce, link.ciphertextHash);
  const [row] = push({ records: [record], counters: { devSeq: link.devSeq, prevHash } }, by);
  return row as HeldRow;
}
// A tombstoned record that the 90-day purge has removed from the server.
const forgotten = async (by: D, tip: Tip) => purged.add(await write(by, tip, { note: 'old' }));

const space = { spaceId: SPACE, counters: alice.counters, seen: {} };
const g = await W.buildGenesis(alice.w, space, alice.recipient);
push(g, alice);
const g0 = tipOf(g);
await forgotten(alice, g0);
const member = (d: D, role: K.Role) => ({ ...d.user, role, history: 'all' as const });
const t1 = await W.buildTransition(alice.w, view(g0, alice), {
  adds: [member(bob, 'admin'), member(carol, 'member')],
});
push(t1, alice);
const v1 = tipOf(t1);
await forgotten(alice, v1);
await forgotten(bob, v1);
const t2 = await W.buildTransition(bob.w, view(v1, bob), {});
push(t2, bob);
const v2 = tipOf(t2);
await forgotten(bob, v2);
const t3 = await W.buildTransition(alice.w, view(v2, alice), {
  adds: [{ ...dave.user, role: 'member', history: 'from-join' }],
});
push(t3, alice);
const v3 = tipOf(t3);
await forgotten(alice, v3);
await write(bob, v3, { note: 'recent' });

// Carol's checkpoint, written while she still holds everything.
const floors = completeFloors(accounted());
const checkpoint = await write(carol, v3, { kind: 'checkpoint', floors });

const knownKeys = new Map([[0, { ek: g.ek, hk: g.hk }]]);
const io = (d: D, entries: Held[]) => ({
  ...{ spaceId: SPACE, entries, self: d.user, uekSecret: d.uek.secretKey },
  ...{ ownDevices: new Set([d.w.deviceId]), isRevokedAbove: () => false, fullResync: true },
});
function writtenFloors() {
  const res = R.verifyRecord(checkpoint.record, {
    ...checkpoint.ctx,
    canWrite: () => true,
    keys: [t3.ek],
  });
  const { payload } = (res as R.VerifiedRecord).inner;
  const written = (payload as { floors: Record<string, number> }).floors;
  const from = { authorDeviceId: carol.w.deviceId, floors: written };
  return purgeFloors([from], (id) => id === carol.w.deviceId);
}

it('replays a purged space with the floors of a written checkpoint to the full state', () => {
  const kept = server.filter((r) => !purged.has(r));
  expect(purged.size).toBe(5);
  const floorsNow = writtenFloors();
  const full = replayKeyring({ ...io(carol, server), knownKeys });
  const after = replayKeyring({ ...io(carol, kept), knownKeys, floors: floorsNow });
  expect(after.chain).toEqual(full.chain);
  expect([after.chain.length, after.warnings]).toEqual([4, []]);
  const write = { spaceId: SPACE, entries: kept, knownKeys, keyring: after, floors: floorsNow };
  expect(writeBlocks({ ...write, epoch: 3, isRevoked: () => false })).toEqual([]);

  const without = replayKeyring({ ...io(carol, kept), knownKeys });
  expect(without.chain.length).toBeLessThan(full.chain.length);
  expect(without.warnings.map((w) => w.code)).toContain('W5');
});

it('admits a from-join member to the purged space', () => {
  const kept = server.filter((r) => !purged.has(r));
  const full = admitJoiner(io(dave, server));
  const after = admitJoiner({ ...io(dave, kept), floors: writtenFloors() });
  expect([after.chain, after.warnings]).toEqual([full.chain, []]);
  expect(full.chain).toHaveLength(1);
  expect(admitJoiner(io(dave, kept)).chain).toEqual([]);
});
