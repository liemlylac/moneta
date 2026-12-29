import * as C from '@moneta/crypto';
import { expect, it, vi } from 'vitest';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { applyEntries } from '../../src/sync/apply-records.js';
import * as P from '../../src/sync/projection.js';
import { createRebuilder } from '../../src/sync/rebuild.js';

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
  const certSig = C.signObject(C.deviceCertCodec, cert, umk.secretKey);
  const revocation = { user, devices: new Map() };
  const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
  const ctx = { cert, certSig, revocation, author };
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}

const alice = await person('alice', 1);
const spaceId = id(0);
const recordId = id(5);
const counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
const g = await C.buildGenesis(alice.w, { spaceId, counters, seen: {} }, alice.recipient);
const parent = C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope);
const money = { amount: 5, currency: 'VND', occurredAt: 1 };
const payload = { kind: 'transaction', ...money, attachments: [] };
const inner = { payload, deleted: false, seen: {}, keyringHead: C.keyringHeadOf(parent) };
const fields = { spaceId, recordId, epoch: 0, schemaVersion: 1, version: 1 };
const device = { authorDeviceId: alice.w.deviceId, devSeq: g.counters.devSeq + 1 };
const header = { ...fields, ...device, prevHash: g.counters.prevHash };
const v1 = await C.encryptRecord(header, inner, g.ek, alice.w.store);
const link = C.chainLinkOf(v1);
const prevHash = C.recordHash(link, link.nonce, link.ciphertextHash);
const edit = { ...header, version: 2, devSeq: header.devSeq + 1, prevHash };
const v2 = await C.encryptRecord(edit, inner, g.ek, alice.w.store);
const tombstone = { ...inner, deleted: true, payload: null };
const deletion = await C.encryptRecord(edit, tombstone, g.ek, alice.w.store);
const stores = () => ({ store: new MemoryLocalStore(), views: new P.MemoryDerivedStore() });
const row = (record: C.RecordEnvelope, seq: number) => ({
  kind: 'row' as const,
  record,
  hints: { seq, updatedAt: new Date(seq).toISOString(), deletedAt: null },
});
const lookup = {
  held: (device: string) => Promise.resolve(device === alice.w.deviceId ? alice.ctx : undefined),
  fetch: () => {
    throw new Error('offline');
  },
};
const session = { spaceId, spaceKind: 'ledger' as const, lookup, self: alice.user };
const ownDevices = new Set([alice.w.deviceId]);
const input = { ...session, ownDevices, uekSecret: alice.uek.secretKey, now: 1, fullResync: true };
const base = g.records.map((record, i) => row(record, i + 1));

it.each(['future', 'deleted', 'tampered'])(
  'matches live projection after dropping views: %s',
  async (kind) => {
    const { store, views } = stores();
    const rebuild = createRebuilder(views, () => ({ ...input, store }));
    const bytes = C.recordSigningInput(2, C.recordAad(v2), v2.nonce, v2.ciphertext);
    const next =
      kind === 'deleted'
        ? deletion
        : kind === 'future'
          ? { ...v2, format: 2, signature: await alice.w.store.sign(bytes) }
          : { ...v2, ciphertext: new Uint8Array(v2.ciphertext.length) };
    await rebuild(spaceId);
    const { judged, replay } = await applyEntries({
      ...input,
      store,
      entries: [...base, row(v1, 20), row(next, 21)],
    });
    const members = [...(replay.history.get(0)?.state.members.values() ?? [])];
    await P.createProjector(store, views)(spaceId, {
      judged,
      members,
      changes: [],
      revision: (await store.read(spaceId)).revision,
    });
    const live = await views.read(spaceId);
    expect(live?.members).toEqual([{ ...alice.user, role: 'admin' }]);
    expect(live?.records.get(recordId)?.version).toBe(kind === 'deleted' ? undefined : 1);
    expect(live?.newerFormat.has(recordId)).toBe(kind === 'future');
    await views.invalidate(spaceId);
    await rebuild(spaceId);
    const rebuilt = await P.readCurrentView(spaceId, store, views);
    expect(rebuilt).toEqual({ ...live, revision: (live?.revision ?? 0) + 1 });
  },
);

it('revisits held evidence on key arrival', async () => {
  const { store, views } = stores();
  let uekSecret = C.generateUserKeys().uek.secretKey;
  const rebuild = createRebuilder(views, () => ({ ...input, store, uekSecret }));
  await applyEntries({ ...input, store, uekSecret, entries: [...base, row(v1, 20)] });
  await rebuild(spaceId);
  expect((await views.read(spaceId))?.pendingGaps.has(recordId)).toBe(true);
  uekSecret = input.uekSecret;
  await rebuild(spaceId);
  const view = await views.read(spaceId);
  expect(view?.records.get(recordId)?.payload).toEqual(payload);
  expect(view?.pendingGaps.size).toBe(0);
});

it.each(['guard', 'ahead', 'missing', 'bytes'])(
  'never publishes a mismatched committed snapshot: %s',
  async (drift) => {
    const { store, views } = stores();
    await applyEntries({ ...input, store, entries: [...base, row(v1, 20), row(v2, 21)] });
    const read = store.read.bind(store);
    let committed = false;
    store.subscribe(() => {
      committed = true;
    });
    vi.spyOn(store, 'read').mockImplementation(async (id) => {
      const held = await read(id);
      if (committed) {
        committed = false;
        const winner = held.winners.get(recordId);
        if (!winner) throw new Error('missing fixture');
        if (drift === 'guard')
          held.versions.set(recordId, { version: 3, authorDeviceId: header.authorDeviceId });
        if (drift === 'ahead') {
          winner.record = v1;
          held.versions.set(recordId, { version: 1, authorDeviceId: header.authorDeviceId });
        }
        if (drift === 'missing') held.versions.delete(recordId);
        if (drift === 'bytes') winner.record.ciphertext.fill(0);
      }
      return held;
    });
    const replace = vi.spyOn(views, 'replaceSpace');
    const rebuild = createRebuilder(views, () => ({ ...input, store }));
    await expect(rebuild(spaceId)).rejects.toMatchObject({ code: 'stale_revision' });
    expect(replace).not.toHaveBeenCalled();
    expect(await views.read(spaceId)).toBeUndefined();
  },
);

it.each(['new', 'edit', 'delete', 'tampered'] as const)(
  'rechecks an unserved own write: %s',
  async (kind) => {
    const { store, views } = stores();
    const entries = kind === 'new' ? base : [...base, row(v1, 20)];
    await applyEntries({ ...input, store, entries });
    const tampered = { ...v2, signature: new Uint8Array(64) };
    const record = { new: v1, edit: v2, delete: deletion, tampered }[kind];
    const { version, authorDeviceId } = record;
    await store.transact(spaceId, (draft) => {
      if (kind !== 'new')
        draft.evidence.push({ kind: 'record', record: v1, seq: 20, receivedAt: 1 });
      const hints = { seq: null, updatedAt: null, deletedAt: null, receivedAt: 1 };
      draft.winners.set(recordId, { record, state: 'verified', dirty: true, ...hints });
      draft.versions.set(recordId, { version, authorDeviceId });
    });
    await createRebuilder(views, () => ({ ...input, store }))(spaceId);
    const view = await P.readCurrentView(spaceId, store, views);
    expect(view?.pendingGaps).toEqual(new Set(kind === 'tampered' ? [recordId] : []));
    if (kind === 'delete' || kind === 'tampered') expect(view?.records.has(recordId)).toBe(false);
    else expect(view?.records.get(recordId)).toMatchObject({ version, seq: null, payload });
  },
);

it.each(['key', 'unpublished'])('marks an unreadable verified winner: %s', async (reason) => {
  const { store, views } = stores();
  await applyEntries({ ...input, store, entries: [...base, row(v1, 20)] });
  const offline =
    reason === 'key'
      ? { uekSecret: C.generateUserKeys().uek.secretKey }
      : { lookup: { ...lookup, held: async () => undefined } };
  await createRebuilder(views, () => ({ ...input, store, ...offline }))(spaceId);
  const view = await P.readCurrentView(spaceId, store, views);
  expect((await store.read(spaceId)).winners.get(recordId)?.state).toBe('verified');
  expect(view?.records.has(recordId)).toBe(false);
  expect(view?.pendingGaps.has(recordId)).toBe(true);
  if (reason === 'unpublished') expect(view?.members).toEqual([]);
});
