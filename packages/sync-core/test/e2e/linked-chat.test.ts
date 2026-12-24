import * as C from '@moneta/crypto';
import type { RecordPayload } from '@moneta/schema';
import { expect, it } from 'vitest';
import { authenticateEntry } from '../../src/local/authorship.js';
import {
  chatLinkWarnings,
  resolveChatLink,
  verifiedKind,
  type ChatEvidence,
  type LinkCopy,
} from '../../src/sync/linked-chat.js';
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
  const server: C.RecordEnvelope[] = [...g.records];
  const view = (b: C.BuiltTransition, last: C.RecordEnvelope) => ({
    ...{ spaceId, seen: {}, recipients: [owner, ...peers].map((p) => p.recipient) },
    ...{ counters: b.counters, state: b.state, ek: b.ek, parent: C.chainLinkOf(last) },
  });
  let tip = g;
  let parent = g.records.at(-1) as C.RecordEnvelope;
  let counted = g.counters;
  const change = async (next: C.KeyringChange) => {
    tip = await C.buildTransition(owner.w, { ...view(tip, parent), counters: counted }, next);
    server.push(...tip.records);
    parent = tip.records.at(-1) as C.RecordEnvelope;
    counted = tip.counters;
  };
  const write = async (payload: RecordPayload) => {
    const header = {
      ...{ spaceId, recordId: id(next++), version: 1, schemaVersion: 1, epoch: tip.state.epoch },
      ...{ authorDeviceId: owner.w.deviceId, devSeq: counted.devSeq + 1 },
      prevHash: counted.prevHash,
    };
    const keyringHead = C.keyringHeadOf(C.chainLinkOf(parent));
    const inner = { payload, deleted: false, seen: {}, keyringHead };
    const record = await C.encryptRecord(header, inner, tip.ek, owner.w.store);
    server.push(record);
    const link = C.chainLinkOf(record);
    const prevHash = C.recordHash(link, link.nonce, link.ciphertextHash);
    counted = { devSeq: header.devSeq, prevHash };
  };
  await change({ adds: peers.map((p) => ({ ...p.user, role: 'member', history: 'from-join' })) });
  return { spaceId, owner, server, change, write };
}
type Space = Awaited<ReturnType<typeof space>>;

// What `reader` computes from the server's rows alone: replay, then payload reading.
async function sync(reader: Person, { spaceId, owner, server }: Space) {
  const known = () => Promise.resolve(owner.ctx);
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
      trustedUmks: [owner.ctx.author.umkPub],
      canWrite: (user: C.UserRef) => applied?.state.members.has(C.memberKey(user)) ?? false,
    };
    return { auth, options };
  });
  return { states, reads };
}

async function links(reader: Person, wallet: Space, chat: Space) {
  const [own, other] = [await sync(reader, wallet), await sync(reader, chat)];
  const records: LinkCopy[] = own.reads.flatMap(({ auth, options }) => {
    const reading = readPayload(auth, { ...options, spaceKind: 'ledger' });
    if (reading.status !== 'verified') return [];
    return reading.inner.payload?.kind === 'linked_chat' ? [{ ...auth, reading }] : [];
  });
  const evidence: ChatEvidence = {
    state: other.states.at(-1),
    kinds: other.reads.flatMap(({ auth, options }) => verifiedKind(auth, options) ?? []),
    usedAsWalletOrPersonal: false,
  };
  const chats = new Map([[chat.spaceId, evidence]]);
  const walletId = wallet.spaceId;
  const state = own.states.at(-1) as C.KeyringState;
  const link = resolveChatLink({ walletId, wallet: state, records, chats });
  const warnings = chatLinkWarnings({ walletId, walletStates: own.states, link, chats });
  return { link, warnings, kinds: evidence.kinds };
}

it('goes from signed spaces to the verdict, then warns until the chat removes the user', async () => {
  const [alice, bob] = await Promise.all([person('alice'), person('bob')]);
  const wallet = await space(id(0), alice, [bob]);
  const chat = await space(id(1), alice, [bob]);
  await chat.write({ kind: 'message', body: 'hi', sentAt: 1, attachments: [] });
  await wallet.write({ kind: 'linked_chat', chatSpaceId: chat.spaceId });

  const first = await links(bob, wallet, chat);
  expect(first.kinds).toContain('message');
  expect(first.link).toMatchObject({ status: 'trusted', chats: [{ chatId: chat.spaceId }] });
  expect(first.warnings).toEqual([]);

  await wallet.change({ removes: [bob.user] });
  const removed = await links(alice, wallet, chat);
  expect(removed.warnings).toMatchObject([
    { code: 'W24', form: 'can_still_read', userId: 'u_bob:a.example', chatId: chat.spaceId },
  ]);

  await chat.change({ removes: [bob.user] });
  expect((await links(alice, wallet, chat)).warnings).toEqual([]);
});

it('does not trust a linked space that really is a ledger', async () => {
  const [alice, bob] = await Promise.all([person('alice'), person('bob')]);
  const wallet = await space(id(2), alice, [bob]);
  const ledger = await space(id(3), alice, [bob]);
  await ledger.write({
    ...{ kind: 'transaction', amount: -1, currency: 'VND', occurredAt: 1, attachments: [] },
  });
  await wallet.write({ kind: 'linked_chat', chatSpaceId: ledger.spaceId });

  const { link, kinds } = await links(alice, wallet, ledger);
  expect(kinds).toContain('transaction');
  expect(link).toMatchObject({ status: 'untrusted', chats: [{ trusted: false }] });
});
