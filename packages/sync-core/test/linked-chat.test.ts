import * as C from '@moneta/crypto';
import * as S from '@moneta/schema';
import { describe, expect, it } from 'vitest';
import {
  chatLinkWarnings,
  resolveChatLink,
  verifiedKind,
  type ChatEvidence,
  type LinkCopy,
} from '../src/sync/linked-chat.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302299a${String(n).padStart(4, '0')}`;
const [WALLET, CHAT, OTHER, RECORD, SECOND] = [id(0), id(1), id(2), id(3), id(4)];
const user = (name: string, serverName = 'a.example') => ({ userId: `u_${name}`, serverName });
const [alice, bob, carol, dan] = ['alice', 'bob', 'carol', 'dan'].map((n) => user(n)) as [
  C.UserRef,
  C.UserRef,
  C.UserRef,
  C.UserRef,
];

function state(epoch: number, admins: C.UserRef[], others: C.UserRef[] = []): C.KeyringState {
  const entry = (role: C.Role) => (u: C.UserRef) =>
    [C.memberKey(u), { ...u, role }] as [string, C.Member];
  return {
    epoch,
    members: new Map([...admins.map(entry('admin')), ...others.map(entry('member'))]),
  };
}
const wallet = state(1, [alice], [bob]);
const unapplied: C.KeyringState = { epoch: -1, members: new Map() };
const chat = (over: Partial<ChatEvidence> = {}): ChatEvidence => ({
  state: state(1, [alice], [bob]),
  kinds: ['epoch', 'message'],
  usedAsWalletOrPersonal: false,
  ...over,
});
const chats = new Map([
  [CHAT, chat()],
  [OTHER, chat()],
]);

type Over = {
  to?: string | null;
  author?: C.UserRef;
  recordId?: string;
  version?: number;
  device?: number;
  spaceId?: string;
  status?: 'verified' | 'pending_key';
  keyClass?: C.KeyClass;
};
function copy(over: Over = {}): LinkCopy {
  const { to = CHAT, author = alice, status = 'verified', keyClass = 'ek' } = over;
  const payload = to === null ? null : ({ kind: 'linked_chat', chatSpaceId: to } as const);
  const inner = { payload, deleted: to === null } as S.RecordInner & { payload: typeof payload };
  return {
    entry: {
      spaceId: over.spaceId ?? WALLET,
      recordId: over.recordId ?? RECORD,
      version: over.version ?? 1,
      authorDeviceId: id(over.device ?? 50),
    },
    ctx: { author },
    reading: status === 'verified' ? { status, keyClass, inner } : { status },
  };
}
const resolve = (records: LinkCopy[], seen = chats, state = wallet) =>
  resolveChatLink({ walletId: WALLET, wallet: state, records, chats: seen });
const named = (chatId: string, trusted: boolean, recordIds = [RECORD]) => ({
  chatId,
  trusted,
  recordIds,
});

describe('resolveChatLink', () => {
  it('trusts a link by an admin of both spaces', () => {
    expect(resolve([copy()])).toEqual({
      status: 'trusted',
      chats: [named(CHAT, true)],
      ignoredRecordIds: [],
    });
  });

  it.each<[string, Partial<ChatEvidence>]>([
    ['the author is only a chat member', { state: state(1, [bob], [alice]) }],
    ['the author is not in the chat', { state: state(1, [bob]) }],
    ['the genesis is not applied', { state: undefined }],
    ['the chat holds a transaction', { kinds: ['message', 'transaction'] }],
    ['the chat holds a contact', { kinds: ['contact'] }],
    ['the chat holds a linked_chat', { kinds: ['linked_chat'] }],
    ['the space is used as a wallet', { usedAsWalletOrPersonal: true }],
  ])('does not trust a chat when %s', (_name, over) => {
    const link = resolve([copy()], new Map([[CHAT, chat(over)]]));
    expect(link).toMatchObject({ status: 'untrusted', chats: [named(CHAT, false)] });
  });

  it('does not trust a chat with no evidence, or the wallet itself', () => {
    expect(resolve([copy()], new Map()).status).toBe('untrusted');
    expect(resolve([copy({ to: WALLET })], new Map([[WALLET, chat()]])).status).toBe('untrusted');
  });

  it('judges admin separately in the wallet and the chat', () => {
    const chatAdminOnly = new Map([[CHAT, chat({ state: state(1, [alice, bob]) })]]);
    const link = resolve([copy({ author: bob })], chatAdminOnly);
    expect(link).toEqual({ status: 'none', chats: [], ignoredRecordIds: [RECORD] });
    const demoted = state(2, [bob], [alice]);
    expect(resolve([copy()], chats, demoted).status).toBe('none');
    expect(resolve([copy({ author: user('alice', 'b.example') })]).status).toBe('none');
  });

  it('reads a live deletion and a non-link payload as no link', () => {
    expect(resolve([copy(), copy({ to: null, version: 2 })])).toMatchObject({
      status: 'none',
      ignoredRecordIds: [],
    });
    const other = copy({ version: 2 });
    if (other.reading.status === 'verified')
      other.reading.inner.payload = { kind: 'category', name: 'x' };
    expect(resolve([copy(), other]).status).toBe('none');
    expect(resolve([]).status).toBe('none');
  });

  it('lets only a wallet admin version replace or retire: any other names no chat', () => {
    for (const to of [OTHER, null]) {
      const link = resolve([copy(), copy({ to, author: bob, version: 2 })]);
      expect(link).toEqual({ status: 'none', chats: [], ignoredRecordIds: [RECORD] });
    }
  });

  it.each<[string, Over]>([
    ['unverified', { version: 9, status: 'pending_key' }],
    ['of a lower version', { version: 1 }],
    ['losing the device tie', { version: 2, device: 60 }],
    ['of another space', { version: 9, spaceId: OTHER }],
    ['under HK', { version: 9, keyClass: 'hk' }],
  ])('ignores a copy that is %s', (_name, over) => {
    const winner = copy({ version: 2 });
    const rival = copy({ to: OTHER, ...over });
    for (const records of [
      [winner, rival],
      [rival, winner],
    ])
      expect(resolve(records)).toMatchObject({ status: 'trusted', chats: [named(CHAT, true)] });
  });

  it('takes the higher version, then the lower device id', () => {
    expect(resolve([copy(), copy({ to: OTHER, version: 2 })]).chats[0]?.chatId).toBe(OTHER);
    expect(resolve([copy(), copy({ to: OTHER, device: 40 })]).chats[0]?.chatId).toBe(OTHER);
  });

  it('reports a conflict with each chat judged for itself', () => {
    const seen = new Map([
      [CHAT, chat()],
      [OTHER, chat({ kinds: ['transaction'] })],
    ]);
    const link = resolve([copy(), copy({ to: OTHER, recordId: SECOND })], seen);
    expect(link.status).toBe('conflict');
    expect(link.chats).toEqual([named(CHAT, true), named(OTHER, false, [SECOND])]);
  });

  it('keeps one chat named twice, trusted only if every record qualifies', () => {
    const both = state(1, [alice, bob]);
    const second = copy({ recordId: SECOND, author: bob });
    for (const records of [
      [copy(), second],
      [second, copy()],
    ]) {
      const link = resolve(records, chats, both);
      expect(link).toMatchObject({ status: 'untrusted', chats: [{ trusted: false }] });
      expect(link.chats[0]?.recordIds).toHaveLength(2);
    }
  });

  it('rejects malformed input', () => {
    const bad: Parameters<typeof resolveChatLink>[0][] = [
      { walletId: 'x', wallet, records: [], chats },
      { walletId: WALLET, wallet: unapplied, records: [], chats },
      { walletId: WALLET, wallet, records: [copy({ version: 0 })], chats },
      { walletId: WALLET, wallet, records: [], chats: new Map([['x', chat()]]) },
      {
        walletId: WALLET,
        wallet,
        records: [],
        chats: new Map([[CHAT, chat({ state: unapplied })]]),
      },
    ];
    for (const input of bad) expect(() => resolveChatLink(input)).toThrow();
  });
});

describe('chatLinkWarnings', () => {
  const before = state(1, [alice], [bob, carol]);
  const after = state(2, [alice], [carol]);
  const link = resolve([copy()]);
  const warn = (over: Partial<Parameters<typeof chatLinkWarnings>[0]> = {}) =>
    chatLinkWarnings({ walletId: WALLET, walletStates: [before, after], link, chats, ...over });
  const stillReads = (who: C.UserRef, chatId = CHAT) => ({
    ...{ code: 'W24', form: 'can_still_read', spaceId: WALLET },
    ...{ userId: `${who.userId}:${who.serverName}`, chatId },
    ...{ candidateChatIds: [], linkChangedByNonAdmin: false },
  });

  it('names a removed wallet member still in the chat, not a chat-only one', () => {
    const seen = new Map([[CHAT, chat({ state: state(1, [alice], [bob, dan]) })]]);
    expect(warn({ chats: seen })).toEqual([stillReads(bob)]);
  });

  it('is silent once the chat removed them, with no removal, or after a re-add', () => {
    const gone = new Map([[CHAT, chat({ state: state(2, [alice]) })]]);
    expect(warn({ chats: gone })).toEqual([]);
    expect(warn({ walletStates: [before] })).toEqual([]);
    expect(warn({ walletStates: [] })).toEqual([]);
    expect(warn({ walletStates: [before, after, state(3, [alice], [bob, carol])] })).toEqual([]);
  });

  it('orders the states by epoch', () => {
    expect(warn({ walletStates: [after, before] })).toEqual([stillReads(bob)]);
  });

  it('warns for every named chat, untrusted ones and unknown members included', () => {
    const seen = new Map([[CHAT, chat({ kinds: ['transaction'] })]]);
    const two = resolve([copy(), copy({ to: OTHER, recordId: SECOND })], seen);
    expect(warn({ link: two, chats: seen })).toEqual([stillReads(bob), stillReads(bob, OTHER)]);
  });

  it('tells two servers apart', () => {
    const remote = user('bob', 'b.example');
    const seen = new Map([[CHAT, chat({ state: state(1, [alice, remote]) })]]);
    const walletStates = [state(1, [alice, bob, remote]), state(2, [alice, bob])];
    expect(warn({ walletStates, chats: seen })).toEqual([stillReads(remote)]);
  });

  it('warns after a non-admin changed the link, listing the hinted chats', () => {
    const ignored = resolve([copy({ author: bob })]);
    expect(warn({ link: ignored, candidateChatIds: [OTHER] })).toEqual([
      {
        ...{ code: 'W24', form: 'can_still_read', spaceId: WALLET, userId: 'u_bob:a.example' },
        ...{ candidateChatIds: [OTHER], linkChangedByNonAdmin: true },
      },
    ]);
    expect(warn({ link: ignored })).toMatchObject([{ candidateChatIds: [] }]);
    expect(warn({ link: resolve([]) })).toEqual([]);
  });

  it('rejects malformed input', () => {
    expect(() => warn({ walletId: 'x' })).toThrow();
    expect(() => warn({ walletStates: [unapplied] })).toThrow();
    expect(() => warn({ candidateChatIds: ['x'] })).toThrow();
  });
});

describe('verifiedKind', async () => {
  const { umk } = C.generateUserKeys();
  const store = new C.MemoryKeyStore();
  const deviceId = id(60);
  const dskPub = C.publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...alice, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const ek = C.generateSpaceKey();
  const ctx = {
    cert,
    certSig: C.signObject(C.deviceCertCodec, cert, umk.secretKey),
    revocation: { user: alice, devices: new Map() },
    author: { ...alice, umkPub: umk.publicKey, trust: 'pinned' as const },
  };
  const read = async (payload: S.RecordPayload | null) => {
    const header = {
      ...{ spaceId: CHAT, recordId: id(61), version: 1, schemaVersion: 1, epoch: 0 },
      ...{ authorDeviceId: deviceId, devSeq: 1, prevHash: C.GENESIS_PREV_HASH },
    };
    const inner = { payload, deleted: payload === null, seen: {}, keyringHead: null };
    const entry = await C.encryptRecord(header, inner, ek, store);
    const link = C.chainLinkOf(entry);
    const candidate = { status: 'authenticated' as const, entry, link, ctx };
    return (keys?: C.Bundle) =>
      verifiedKind(candidate, {
        ...(keys && { keys }),
        ...{ verdict: undefined, trustedUmks: [umk.publicKey], canWrite: () => true },
      });
  };

  it.each<S.RecordPayload>([
    { kind: 'message', body: 'hi', sentAt: 1, attachments: [] },
    { kind: 'category', name: 'food' },
    {
      ...{ kind: 'contact', userId: bob.userId, serverName: bob.serverName },
      ...{ umkPub: 'A'.repeat(43), verified: false, pinnedAt: 1 },
    },
  ])('names a verified $kind whatever the space is served as', async (payload) => {
    expect((await read(payload))({ ek })).toBe(payload.kind);
  });

  it('names nothing without the key, with a wrong one, or for a deletion', async () => {
    const category = await read({ kind: 'category', name: 'food' });
    expect(category()).toBeUndefined();
    expect(category({ ek: C.generateSpaceKey() })).toBeUndefined();
    expect((await read(null))({ ek })).toBeUndefined();
  });
});
