import { v7 as uuidv7 } from 'uuid';
import { expect, it } from 'vitest';
import { publicKeyFromJwk } from '../../../src/v2/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../../src/v2/identity.js';
import { uekBindingCodec, type UserRef } from '../../../src/v2/identity.js';
import * as K from '../../../src/v2/keyring.js';
import * as W from '../../../src/v2/keyring-writer.js';
import { replayKeyring, type Held, type HeldRow } from '../../../src/v2/keyring-replay.js';
import * as R from '../../../src/v2/records.js';
import { MemoryKeyStore } from '../../../src/v2/testing/memory-keystore.js';
import { writeBlocks } from '../../../src/v2/write-rules.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000e08';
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
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}
type D = Awaited<ReturnType<typeof device>>;
const all = await Promise.all('alice carol mallory'.split(' ').map((n, i) => device(n, i + 1)));
const [alice, carol, mallory] = all as [D, D, D];
const recipients = all.map((d) => d.recipient);

const server: HeldRow[] = [];
const push = (b: { records: R.RecordEnvelope[] }, by: D) =>
  b.records.map((record) => {
    const row = { seq: server.length + 1, record, ctx: by.ctx };
    server.push(row);
    return row;
  });
const view = (b: W.BuiltTransition, counters = b.counters): W.KeyringView => {
  const parent = R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope);
  return { spaceId: SPACE, seen: {}, recipients, counters, state: b.state, parent, ek: b.ek };
};
async function write(by: D, c: W.Counters, epoch: number, key: Uint8Array, head: R.KeyringHead) {
  const header = { spaceId: SPACE, recordId: uuidv7(), epoch, schemaVersion: 1, version: 1 };
  const own = { authorDeviceId: by.w.deviceId, devSeq: c.devSeq + 1, prevHash: c.prevHash };
  const inner = { payload: { note: 'coffee' }, deleted: false, seen: {}, keyringHead: head };
  return { records: [await R.encryptRecord({ ...header, ...own }, inner, key, by.w.store)] };
}
const headOf = (b: { records: R.RecordEnvelope[] }) =>
  R.keyringHeadOf(R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope));
const open = (row: HeldRow, keys: Uint8Array[]) =>
  R.verifyRecord(row.record, { ...row.ctx, canWrite: () => true, keys });

const start = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
const g = await W.buildGenesis(
  alice.w,
  { spaceId: SPACE, counters: start, seen: {} },
  alice.recipient,
);
// `all` history: EK_0 reaches Carol and Mallory through a key_share (P1b-09), given here directly.
const knownKeys = new Map([[0, { ek: g.ek, hk: g.hk }]]);
const replayAs = (d: D, entries: Held[]) =>
  replayKeyring({
    ...{ spaceId: SPACE, entries, self: d.user, uekSecret: d.uek.secretKey, knownKeys },
    ...{ ownDevices: new Set([d.w.deviceId]), isRevokedAbove: () => false, fullResync: true },
  });
function carolSees(entries: Held[], epoch?: number) {
  const keyring = replayAs(carol, entries);
  const applied = keyring.chain.at(-1)?.state.epoch ?? -1;
  const io = { spaceId: SPACE, entries, knownKeys, keyring, epoch: epoch ?? applied };
  return { keyring, applied, blocks: writeBlocks({ ...io, isRevoked: () => false }) };
}

it('the server hides Alice’s removal of Mallory: Carol refuses to write until it is served', async () => {
  const member = (d: D) => ({ ...d.user, role: 'member' as const, history: 'all' as const });
  const t1 = await W.buildTransition(alice.w, view(g), { adds: [member(carol), member(mallory)] });
  const t2 = await W.buildTransition(alice.w, view(t1), { removes: [mallory.user] });
  const later = await write(alice, t2.counters, 2, t2.ek, headOf(t2));
  const shared = [...push(g, alice), ...push(t1, alice)];
  const [remove, epochRecord] = push(t2, alice) as [HeldRow, HeldRow];
  const laterRow = push(later, alice);

  // Carol holds t2's epoch record and Alice's later record naming it, but not the remove.
  const hidden = carolSees([...shared, epochRecord, ...laterRow]);
  expect(hidden.applied).toBe(1);
  const named = hidden.blocks.map((b) => [b.code, b.deviceIds, b.recordIds]);
  expect(named).toEqual([
    ['W5b', [alice.w.deviceId], [epochRecord.record.recordId]],
    ['W5b', [alice.w.deviceId], [later.records[0]?.recordId]],
  ]);

  // The server serves it: Carol applies epoch 2 and may write there, never under epoch 1.
  const full = carolSees([...shared, remove, epochRecord, ...laterRow]);
  expect([full.applied, full.blocks]).toEqual([2, []]);
  const stale = carolSees(server, 1).blocks.map((b) => b.code);
  expect(stale).toEqual(['stale_epoch']);
  const bundle = full.keyring.chain.at(-1)?.bundle as K.Bundle;
  const [mine] = push(await write(carol, start, 2, bundle.ek, headOf(t2)), carol) as [HeldRow];
  expect(open(mine, [bundle.ek]).status).toBe('verified');

  // Mallory replays the same server: she gets no key for epoch 2 and cannot open Carol's record.
  const malloryView = replayAs(mallory, server);
  expect(malloryView.chain.at(-1)?.state.epoch).toBe(1);
  const malloryKeys = malloryView.chain.flatMap((c) =>
    [c.bundle?.ek, c.bundle?.hk].filter((k) => k !== undefined),
  );
  expect(() => open(mine, malloryKeys)).toThrow(
    expect.objectContaining({ code: 'bad_ciphertext' }),
  );
});
