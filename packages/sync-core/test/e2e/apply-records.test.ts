import * as C from '@moneta/crypto';
import { encodePushRecord } from '@moneta/protocol';
import { expect, it } from 'vitest';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { applyEntries } from '../../src/sync/apply-records.js';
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

it('pulls a peer write from a server that only stores records, then survives its lies', async () => {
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
  const parent = C.chainLinkOf(invite.records.at(-1) as C.RecordEnvelope);
  const header = { spaceId, recordId: id(5), epoch: 1, schemaVersion: 1, version: 1 };
  const own = { authorDeviceId: carol.w.deviceId, devSeq: 1, prevHash: C.GENESIS_PREV_HASH };
  const payload = { kind: 'transaction', amount: 5, currency: 'VND', occurredAt: 1 };
  const inner = { payload, deleted: false, seen: {}, keyringHead: C.keyringHeadOf(parent) };
  const spend = await C.encryptRecord({ ...header, ...own }, inner, invite.ek, carol.w.store);

  let seq = 0;
  const wire = (records: C.RecordEnvelope[]) => {
    const hints = { updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null };
    const entries = records.map((record) => {
      const { deleted: _deleted, ...sent } = encodePushRecord(record, false);
      return { ...sent, seq: ++seq, ...hints };
    });
    return { records: entries, nextSeq: seq, hasMore: false };
  };
  const store = new MemoryLocalStore();
  const directory = new Map([alice, carol].map((p) => [p.w.deviceId, p.ctx]));
  const lookup = {
    held: () => Promise.resolve(undefined),
    fetch: (device: string) => Promise.resolve(directory.get(device)),
  };
  const pull = (raw: ReturnType<typeof wire>) => {
    const page = decodePage(raw, spaceId);
    return applyEntries({
      ...{ store, lookup, spaceId, spaceKind: 'ledger', self: alice.user, now: 1 },
      ...{ ownDevices: new Set([alice.w.deviceId]), uekSecret: alice.uek.secretKey },
      ...{ entries: page.entries, cursor: page.nextSeq, fullResync: true },
    });
  };

  const early = await pull(wire([...g.records, spend]));
  expect(early.changes.filter((c) => c.type === 'verified').length).toBe(g.records.length);
  const joined = await pull(wire([...invite.records]));
  expect(joined.changes).toContainEqual(
    expect.objectContaining({ type: 'verified', record: spend, author: carol.user }),
  );
  expect(joined.warnings).toEqual([]);

  const tampered = { ...spend, ciphertext: spend.ciphertext.map((b, i) => (i ? b : b ^ 1)) };
  const lied = await pull(wire([tampered]));
  expect(lied.changes).toEqual([]);
  expect(lied.warnings.map((w) => w.code)).toEqual(['W3']);
  const data = await store.read(spaceId);
  expect(data.winners.get(id(5))?.record).toEqual(spend);
  expect([data.cursor, data.versions.get(id(5))?.version]).toEqual([seq, 1]);
});
