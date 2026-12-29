import { MemoryCertificateStore } from '../../src/local/certificate-store.js';
import * as C from '@moneta/crypto';
import { encodePushRecord } from '@moneta/protocol';
import { toBase64url as b64 } from '@moneta/schema';
import { it, expect } from 'vitest';
import { createRequestClient } from '../../src/client/request.js';
import { createRemoteSync } from '../../src/client/remote-sync.js';
import { MemoryTrustStore } from '../../src/local/trust-store.js';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { applyEntries } from '../../src/sync/apply-records.js';
import type { ClientWarning } from '../../src/local/warnings.js';
const id = (n: number) => `01890a5d-ac96-774b-bcce-b3024${String(n).padStart(7, '0')}`;
const spaceId = id(0);
let next = 100;
async function person(name: string) {
  const user = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = C.generateUserKeys();
  const store = new C.MemoryKeyStore();
  const deviceId = id(next++);
  const dskPub = C.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = C.signObject(C.uekBindingCodec, binding, umk.secretKey);
  const trust = 'pinned' as const;
  const recipient = { ...binding, uekBindingSig, umkPub: umk.publicKey, trust };
  const certSig = C.signObject(C.deviceCertCodec, cert, umk.secretKey);
  const directory = {
    ...user,
    ...{ umkPub: b64(umk.publicKey), rotations: [], revocations: [] },
    devices: [{ object: { ...cert, dskPub: b64(dskPub) }, signature: b64(certSig) }],
    uekBinding: { object: { ...user, uekPub: b64(uek.publicKey) }, signature: b64(uekBindingSig) },
  };
  return { directory, recipient, user, uek, w: { store, deviceId, user } };
}
const a = await person('alice'),
  b = await person('bob');
const counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
const space = { spaceId, counters, seen: {} };
const g = await C.buildGenesis(a.w, space, a.recipient);
const parent = (t: C.BuiltTransition) => C.chainLinkOf(t.records.at(-1)!);
const view = (t: C.BuiltTransition) => ({
  ...space,
  ...{ counters: t.counters, state: t.state, ek: t.ek, parent: parent(t) },
  recipients: [a.recipient, b.recipient],
});
const join = await C.buildTransition(a.w, view(g), {
  adds: [{ ...b.user, role: 'member', history: 'from-join' }],
});
const leave = await C.buildTransition(a.w, view(join), { removes: [b.user] });
const tx = await C.encryptRecord(
  {
    spaceId,
    ...{ recordId: id(50), authorDeviceId: b.w.deviceId, epoch: 1, version: 1, schemaVersion: 1 },
    ...counters,
    devSeq: 1,
  },
  {
    payload: { kind: 'transaction', amount: 1, currency: 'VND', occurredAt: 1 },
    ...{ deleted: false, seen: {} },
    keyringHead: C.keyringHeadOf(parent(join)),
  },
  join.ek,
  b.w.store,
);
function row(record: C.RecordEnvelope, i: number) {
  const { deleted: _deleted, ...wire } = encodePushRecord(record, false);
  return { ...wire, seq: i + 1, updatedAt: '2026-12-01T00:00:00.000Z', deletedAt: null };
}
async function reader(records: unknown[], forged = false) {
  const trust = new MemoryTrustStore(),
    store = new MemoryLocalStore();
  await trust.pin('own', { ...a.user, umkPub: a.recipient.umkPub });
  const calls: string[] = [],
    warnings: ClientWarning[] = [];
  const session = {
    ...{ userId: a.user.userId, accessToken: 'a.b.c', refreshToken: 'refresh' },
    ...{ expiresIn: 600, provisional: false },
  };
  const directories = { u_alice: a.directory, u_bob: forged ? null : b.directory };
  const client = createRequestClient({
    ...{ keys: a.w.store, apiBase: 'https://a.example' },
    session: { session, expiresAt: Date.now() + 600000 },
    saveSession: async () => {},
    send: async (req) => {
      const url = new URL(req.url);
      const path = url.pathname.split('/').at(-1)!;
      calls.push(path);
      const first = url.searchParams.get('since') === '0';
      const kind = calls.length === 1 ? 'ledger' : 'chat';
      const spaces = [{ spaceId, kind, headSeq: 0, homeServer: 'a.example' }];
      const members = [{ userId: 'u_eve', role: 'admin' }];
      const page = {
        records: first ? [null, ...records] : [],
        hasMore: first,
        nextSeq: records.length + 1,
      };
      const answers: Record<string, unknown> = {
        spaces: { spaces },
        members: { members },
        [spaceId]: page,
        ...directories,
      };
      const answer = answers[path] ?? null;
      return {
        status: 200,
        headers: { get: (n) => (n === 'content-type' ? 'application/json' : null) },
        body: (async function* () {
          yield new TextEncoder().encode(JSON.stringify(answer));
        })(),
      };
    },
  });
  const context = {
    ownUser: a.user,
    certificates: new MemoryCertificateStore(),
    openEvidence: async () => undefined,
  };
  const restart = () => createRemoteSync(client, trust, context, (w) => warnings.push(w));
  await restart().list();
  const remote = restart();
  await remote.list();
  await remote.list();
  const { pull, ...ports } = await remote.beginPull(spaceId, store);
  let since = 0;
  for (;;) {
    const page = await pull({ since, limit: 50 });
    since = page.nextSeq;
    const result = await applyEntries({
      ...ports,
      store,
      spaceId,
      entries: page.entries,
      cursor: since,
      ...{ self: a.user, ownDevices: new Set([a.w.deviceId]), uekSecret: a.uek.secretKey },
      ...{ fullResync: true, now: 1000 },
    });
    warnings.push(...result.warnings);
    if (!page.hasMore) break;
  }
  return { data: await store.read(spaceId), calls, warnings, remote, store, directories };
}
it('verifies departed author from epoch hints despite stale listing and invalid sibling', async () => {
  const rows = [...g.records, ...join.records, tx, ...leave.records].map(row);
  const { calls, warnings, data, remote, store, directories } = await reader(rows);
  expect(calls.slice(4)).toEqual([spaceId, 'u_alice', 'u_bob', spaceId]);
  expect(warnings.filter((w) => w.code === 'space_kind_changed')).toEqual([
    { code: 'space_kind_changed', spaceId, pinnedKind: 'ledger', servedKind: 'chat' },
  ]);
  expect(warnings).toContainEqual({
    code: 'W4',
    spaceId,
    unsignedUserIds: ['u_eve:a.example'],
    unlistedUserIds: ['u_alice:a.example'],
  });
  expect(data.cursor).toBe(rows.length + 1);
  expect(data.winners.get(tx.recordId)?.state).toBe('verified');
  directories.u_bob = { ...b.directory, devices: [] };
  const next = await remote.beginPull(spaceId, store);
  expect((await next.lookup.fetch(b.w.deviceId))?.author.userId).toBe('u_bob');
  expect(warnings).toContainEqual({ code: 'W2', ...b.user });
});
it('uses forged epochs only for bounded discovery', async () => {
  const bad = { ...join.records.at(-1)!, signature: new Uint8Array(64) };
  const { calls, data } = await reader([bad, bad, tx].map(row), true);
  expect(calls.slice(4)).toEqual([spaceId, 'u_alice', 'u_bob', 'u_eve', spaceId]);
  expect(data.winners.size).toBe(0);
  expect(data.appliedHeads.size).toBe(0);
  expect([...data.rejected.values()]).toContainEqual(
    expect.objectContaining({ recordId: tx.recordId, reason: 'unknown_device' }),
  );
});
