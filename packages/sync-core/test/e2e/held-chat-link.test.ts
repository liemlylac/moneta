import * as C from '@moneta/crypto';
import type { RecordPayload } from '@moneta/schema';
import { expect, it } from 'vitest';
import { authenticateEntry } from '../../src/local/authorship.js';
import { verifiedKind, type ChatEvidence, type LinkCopy } from '../../src/sync/linked-chat.js';
import { MemoryHeldLinks } from '../../src/local/held-links.js';
import { effectiveChatLinks } from '../../src/sync/held-chat-link.js';
import { readPayload } from '../../src/sync/payload.js';
import { replaySpace } from '../../src/sync/replay.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302399a${String(n).padStart(4, '0')}`;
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
  const recipient = { ...binding, uekBindingSig, umkPub: umk.publicKey, trust: 'pinned' as const };
  const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
  const ctx = {
    cert,
    certSig: C.signObject(C.deviceCertCodec, cert, umk.secretKey),
    revocation: { user, devices: new Map() },
    author,
  };
  return { user, uek, ctx, recipient, w: { store, deviceId, user } };
}
type Person = Awaited<ReturnType<typeof person>>;

// A space as its creator writes it; `server` is all any reader gets.
async function space(spaceId: string, owner: Person, peers: Person[]) {
  const counters = { devSeq: 0, prevHash: C.GENESIS_PREV_HASH };
  const g = await C.buildGenesis(owner.w, { spaceId, counters, seen: {} }, owner.recipient);
  const parent = C.chainLinkOf(g.records.at(-1) as C.RecordEnvelope);
  const tip = await C.buildTransition(
    owner.w,
    {
      spaceId,
      seen: {},
      recipients: [owner, ...peers].map((p) => p.recipient),
      counters: g.counters,
      state: g.state,
      ek: g.ek,
      parent,
    },
    { adds: peers.map((p) => ({ ...p.user, role: 'member', history: 'from-join' })) },
  );
  const server = [...g.records, ...tip.records];
  const keyringHead = C.keyringHeadOf(C.chainLinkOf(tip.records.at(-1) as C.RecordEnvelope));
  const write = async (
    payload: RecordPayload | null,
    author = owner,
    previous?: C.RecordEnvelope,
  ) => {
    const counted = author === owner ? tip.counters : counters;
    const header = {
      spaceId,
      recordId: previous?.recordId ?? id(next++),
      version: (previous?.version ?? 0) + 1,
      schemaVersion: 1,
      epoch: tip.state.epoch,
      authorDeviceId: author.w.deviceId,
      devSeq: counted.devSeq + 1,
      prevHash: counted.prevHash,
    };
    const record = await C.encryptRecord(
      header,
      { payload, deleted: payload === null, seen: {}, keyringHead },
      tip.ek,
      author.w.store,
    );
    server.push(record);
    return record;
  };
  return { spaceId, owner, peers, server, write };
}
type Space = Awaited<ReturnType<typeof space>>;

// What `reader` computes from the server's rows alone: replay, then payload reading.
async function sync(reader: Person, { spaceId, owner, peers, server }: Space) {
  const known = (deviceId: string) =>
    Promise.resolve([owner, ...peers].find((p) => p.w.deviceId === deviceId)?.ctx);
  const rows = await Promise.all(
    server.map(async (record, seq) => {
      const auth = await authenticateEntry(record, { held: known, fetch: known });
      if (auth.status !== 'authenticated') throw new Error(auth.status);
      return { seq, record, auth };
    }),
  );
  const replay = replaySpace({
    ...{ spaceId, self: reader.user, uekSecret: reader.uek.secretKey },
    entries: rows.map(({ seq, record, auth }) => ({ seq, record, ctx: auth.ctx })),
    ...{ ownDevices: new Set([reader.w.deviceId]), isRevokedAbove: () => false, fullResync: true },
  });
  const states = [...replay.history.values()].map((applied) => applied.state);
  const reads = rows.map(({ record, auth }) => {
    const applied = replay.history.get(record.epoch);
    const options = {
      ...(applied?.bundle && { keys: applied.bundle }),
      verdict: replay.records.get(`${record.recordId}/${String(record.version)}`),
      trustedUmks: [auth.ctx.author.umkPub],
      canWrite: (user: C.UserRef) => applied?.state.members.has(C.memberKey(user)) ?? false,
    };
    return { auth, options };
  });
  const reverify = async (entry: C.RecordEnvelope) => {
    const auth = await authenticateEntry(entry, { held: known, fetch: known });
    if (auth.status !== 'authenticated') return undefined;
    const applied = replay.history.get(entry.epoch);
    const reading = readPayload(auth, {
      spaceKind: 'ledger',
      ...(applied?.bundle && { keys: applied.bundle }),
      verdict: replay.verdicts.get(C.keyringHeadOf(C.chainLinkOf(entry)).hash),
      trustedUmks: [auth.ctx.author.umkPub],
      canWrite: (user) => applied?.state.members.has(C.memberKey(user)) ?? false,
    });
    return { ctx: auth.ctx, reading };
  };
  return { states, reads, reverify };
}

it.each([false, true])(
  'preserves the signed link after a member change (deletion=%s) and another replay',
  async (deleted) => {
    const [alice, bob] = await Promise.all([person('alice'), person('bob')]);
    const wallet = await space(id(0), alice, [bob]);
    const chat = await space(id(1), alice, [bob]);
    const first = await wallet.write({ kind: 'linked_chat', chatSpaceId: chat.spaceId });
    const store = new MemoryHeldLinks();
    const run = async (only?: C.RecordEnvelope) => {
      const [own, other] = await Promise.all([sync(alice, wallet), sync(alice, chat)]);
      const records: (LinkCopy & { entry: C.RecordEnvelope })[] = own.reads.flatMap(
        ({ auth, options }) => {
          if (!('ciphertext' in auth.entry) || (only && auth.entry !== only)) return [];
          const reading = readPayload(auth, { ...options, spaceKind: 'ledger' });
          return [{ entry: auth.entry, ctx: auth.ctx, reading }];
        },
      );
      const evidence: ChatEvidence = {
        state: other.states.at(-1),
        kinds: other.reads.flatMap(({ auth, options }) => verifiedKind(auth, options) ?? []),
        usedAsWalletOrPersonal: false,
      };
      const state = own.states.at(-1);
      if (!state) throw new Error('wallet not applied');
      return effectiveChatLinks({
        walletId: wallet.spaceId,
        wallet: state,
        walletStates: own.states,
        self: alice.user,
        chats: new Map([[chat.spaceId, evidence]]),
        chatStates: new Map([[chat.spaceId, other.states]]),
        records,
        stubs: [],
        hints: [],
        store,
        reverify: own.reverify,
      });
    };
    expect((await run()).adds.status).toBe('trusted');
    const changed = await wallet.write(
      deleted ? null : { kind: 'linked_chat', chatSpaceId: id(9) },
      bob,
      first,
    );
    for (let restart = 0; restart < 2; restart++) {
      const result = await run(changed);
      expect(result.adds.status).toBe('none');
      expect(result.removals.chats).toEqual([
        { chatId: chat.spaceId, trusted: true, recordIds: [first.recordId] },
      ]);
      expect(result.repairs).toEqual([
        { recordId: first.recordId, chatSpaceId: chat.spaceId, version: 3 },
      ]);
      expect((await store.read(wallet.spaceId)).rows).toEqual([first]);
    }
    const damaged = await store.read(wallet.spaceId);
    damaged.rows[0]?.signature.fill(0);
    await store.replace(wallet.spaceId, damaged.revision, damaged.rows);
    const rejected = await run(changed);
    expect(rejected.removals.chats).toEqual([]);
    expect(rejected.warnings).toContainEqual({
      code: 'W3',
      spaceId: wallet.spaceId,
      count: 1,
      recordIds: [first.recordId],
      reasons: ['invalid_held_link'],
    });
  },
);
