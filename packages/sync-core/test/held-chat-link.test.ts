import * as C from '@moneta/crypto';
import type * as S from '@moneta/schema';
import { expect, it } from 'vitest';
import { MemoryHeldLinks } from '../src/local/held-links.js';
import { effectiveChatLinks, linkRepair } from '../src/sync/held-chat-link.js';
import type { ChatEvidence, LinkCopy } from '../src/sync/linked-chat.js';

const id = (n: number) => `01890a5d-ac96-774b-bcce-b302299a${String(n).padStart(4, '0')}`;
const WALLET = id(1);
const CHAT = id(2);
const OTHER = id(3);
const RECORD = id(4);
const alice = { userId: 'u_alice', serverName: 'a.example' };
const bob = { userId: 'u_bob', serverName: 'a.example' };
const carol = { userId: 'u_carol', serverName: 'a.example' };
function state(epoch: number, admins: C.UserRef[], members: C.UserRef[] = []): C.KeyringState {
  const entry =
    (role: C.Role) =>
    (user: C.UserRef): [string, C.Member] => [C.memberKey(user), { ...user, role }];
  return {
    epoch,
    members: new Map([...admins.map(entry('admin')), ...members.map(entry('member'))]),
  };
}
const wallet = state(1, [alice], [bob]);
const before = state(0, [alice], [bob, carol]);
const chats = new Map<string, ChatEvidence>(
  [CHAT, OTHER].map((chatId) => [
    chatId,
    { state: before, kinds: ['message'], usedAsWalletOrPersonal: false },
  ]),
);
type Copy = LinkCopy & { entry: C.RecordEnvelope };
const copy = (version = 1, author = alice, to: string | null = CHAT, recordId = RECORD): Copy => {
  const payload = to === null ? null : { kind: 'linked_chat' as const, chatSpaceId: to };
  return {
    entry: {
      spaceId: WALLET,
      recordId,
      version,
      authorDeviceId: author === alice ? id(10) : id(11),
      epoch: 0,
      schemaVersion: 1,
      format: 1,
      devSeq: version,
      prevHash: new Uint8Array(32),
      nonce: new Uint8Array(24),
      ciphertext: new Uint8Array([version]),
      signature: new Uint8Array(64),
    },
    ctx: { author },
    reading: {
      status: 'verified',
      keyClass: 'ek',
      inner: { payload, deleted: to === null, seen: {}, keyringHead: null },
    },
  };
};
const stub = (row: Copy) => ({ entry: C.stubOf(row.entry), ctx: row.ctx });

function setup() {
  const store = new MemoryHeldLinks();
  const first = copy();
  const input = {
    walletId: WALLET,
    wallet,
    walletStates: [before, wallet],
    self: alice,
    chats,
    chatStates: new Map([
      [CHAT, [before]],
      [OTHER, [before]],
    ]),
    store,
    records: [first],
    stubs: [],
    hints: [],
    reverify: (entry: C.RecordEnvelope) => Promise.resolve(entry.version === 1 ? first : undefined),
  } satisfies Parameters<typeof effectiveChatLinks>[0];
  const run = (over: Partial<Parameters<typeof effectiveChatLinks>[0]> = {}) =>
    effectiveChatLinks({ ...input, ...over });
  return { store, run, first, input };
}

it.each([OTHER, null])(
  'keeps the trusted envelope for removals after a member writes %s',
  async (to) => {
    const { store, run, first } = setup();
    expect((await run()).adds.status).toBe('trusted');
    const changed = copy(2, bob, to);
    for (let restart = 0; restart < 2; restart++) {
      const result = await run({ records: [changed] });
      expect(result.adds.status).toBe('none');
      expect(result.removals.chats).toEqual([{ chatId: CHAT, trusted: true, recordIds: [RECORD] }]);
      expect(result.warnings).toContainEqual({
        code: 'W24',
        form: 'link_changed',
        spaceId: WALLET,
        chatId: CHAT,
      });
      expect(result.repairs).toEqual([{ recordId: RECORD, chatSpaceId: CHAT, version: 3 }]);
      expect(
        result.warnings.some(
          (warning) =>
            warning.code === 'W24' && warning.form === 'can_still_read' && !warning.chatId,
        ),
      ).toBe(false);
      expect((await store.read(WALLET)).rows).toEqual([first.entry]);
    }
  },
);

it('replaces and retires held rows on admin versions', async () => {
  const { store, run } = setup();
  await run();
  const replacement = copy(2, alice, OTHER);
  expect((await run({ records: [replacement] })).adds.chats[0]?.chatId).toBe(OTHER);
  expect((await store.read(WALLET)).rows).toEqual([replacement.entry]);
  const result = await run({
    records: [copy(3, alice, null)],
    reverify: () => Promise.resolve(replacement),
  });
  expect(result.removals.status).toBe('none');
  expect((await store.read(WALLET)).rows).toEqual([]);
});

it('keeps W24 when an authenticated newer admin stub blocks repair', async () => {
  const { run } = setup();
  await run();
  const result = await run({ records: [copy(2, bob, OTHER)], stubs: [stub(copy(3))] });
  expect(result.repairs).toEqual([]);
  expect(result.warnings).toContainEqual({
    code: 'W24',
    form: 'link_changed',
    spaceId: WALLET,
    chatId: CHAT,
  });
  expect(result.removals.chats[0]?.chatId).toBe(CHAT);
});

it('rejects held copies that fail current verification or have no historical admin', async () => {
  const { store, run, first } = setup();
  await run();
  const member = copy(1, bob);
  const bobAdmin = state(1, [bob], [alice]);
  const history = new Map([[CHAT, [bobAdmin]]]);
  for (const [read, chatStates] of [
    [undefined, history],
    [member, history],
    [first, new Map()],
  ] as const) {
    const result = await run({
      records: [],
      reverify: () => Promise.resolve(read),
      chatStates,
      chats: new Map([
        [CHAT, { state: bobAdmin, kinds: ['message'], usedAsWalletOrPersonal: false }],
      ]),
    });
    expect(result.removals.chats).toEqual([]);
    expect(result.warnings).toContainEqual({
      code: 'W3',
      spaceId: WALLET,
      count: 1,
      recordIds: [RECORD],
      reasons: ['invalid_held_link'],
    });
  }
  expect((await store.read(WALLET)).rows).toEqual([first.entry]);
});

it('continues to use a held link when its author was demoted', async () => {
  const { run } = setup();
  await run();
  const demoted = state(2, [bob], [alice]);
  const result = await run({
    wallet: demoted,
    walletStates: [before, wallet, demoted],
    records: [copy()],
  });
  expect(result.removals.chats[0]?.chatId).toBe(CHAT);
  expect(result.adds.status).toBe('none');
  expect(result.repairs).toEqual([]);
  const repaired = await run({
    self: bob,
    wallet: demoted,
    walletStates: [before, wallet, demoted],
    records: [copy()],
    chats: new Map([[CHAT, { state: demoted, kinds: ['message'], usedAsWalletOrPersonal: false }]]),
  });
  expect(repaired.removals.chats[0]?.trusted).toBe(false);
  expect(repaired.repairs).toEqual([{ recordId: RECORD, chatSpaceId: CHAT, version: 2 }]);
});

it('warns for unknown member deletion only with candidate hints, and never names a removal', async () => {
  const { run } = setup();
  const deleted = copy(2, bob, null);
  const hints = [
    { spaceId: CHAT, parentSpaceId: WALLET },
    { spaceId: OTHER, parentSpaceId: id(9) },
  ];
  const warning = {
    code: 'W24',
    form: 'can_still_read',
    spaceId: WALLET,
    userId: 'u_carol:a.example',
    candidateChatIds: [CHAT],
    linkChangedByNonAdmin: true,
  };
  const result = await run({ records: [deleted], hints });
  expect(result.warnings).toEqual([warning]);
  expect(result.removals.chats).toEqual([]);
  expect((await run({ records: [deleted] })).warnings).toEqual([]);
  const known = copy(1, bob);
  if (known.reading.status === 'verified')
    known.reading.inner.payload = { kind: 'category', name: 'food' } satisfies S.RecordPayload;
  expect((await run({ records: [known, deleted], hints })).warnings).toEqual([]);
  expect((await run({ records: [copy(2, alice, null)], hints })).warnings).toEqual([]);
  expect((await run({ records: [deleted], hints, self: bob })).warnings).toEqual([]);
  expect((await run({ records: [copy(2, bob, OTHER)] })).warnings).toMatchObject([
    { linkChangedByNonAdmin: true },
  ]);
});

it('repair requires both admin roles, scopes stubs to the record and respects version limits', () => {
  const { first, input } = setup();
  const params = { ...input, held: first, records: [copy(2, bob, OTHER)], stubs: [] };
  expect(linkRepair(params)).toMatchObject({ version: 3 });
  expect(linkRepair({ ...params, self: bob })).toBeUndefined();
  expect(linkRepair({ ...params, chats: new Map() })).toBeUndefined();
  expect(
    linkRepair({ ...params, stubs: [stub(copy(9, alice, CHAT, id(5))), stub(copy(4, bob))] }),
  ).toMatchObject({ version: 5 });
  expect(linkRepair({ ...params, records: [copy(C.MAX_VERSION, bob)] })).toBeUndefined();
  expect(linkRepair({ ...params, stubs: [stub(copy(2))] })).toBeUndefined();
});

it('uses an absent held version only for removals and never lets an older admin deletion retire it', async () => {
  const { run, store, first } = setup();
  await run();
  const result = await run({ records: [] });
  expect(result.adds.status).toBe('none');
  expect(result.removals.chats[0]?.chatId).toBe(CHAT);
  expect(result.repairs).toEqual([]);
  const older = copy(1, alice, null);
  older.entry.authorDeviceId = id(99);
  await run({ records: [older] });
  expect((await store.read(WALLET)).rows).toEqual([first.entry]);
});

it('withholds repair when a wallet admin has already replaced the held version', () => {
  const { first, input } = setup();
  expect(linkRepair({ ...input, held: first, records: [copy(2, alice, OTHER)] })).toBeUndefined();
});

it('repair ignores older admin stubs and opening-key copies, and needs a real chat', () => {
  const { input } = setup();
  const held = copy(3);
  const params = { ...input, held, records: [copy(4, bob, OTHER)], stubs: [stub(copy(2))] };
  expect(linkRepair(params)).toMatchObject({ version: 5 });
  const history = copy(5);
  if (history.reading.status === 'verified') history.reading.keyClass = 'hk';
  expect(linkRepair({ ...params, records: [...params.records, history] })).toMatchObject({
    version: 6,
  });
  const ledger = { state: before, kinds: ['transaction' as const], usedAsWalletOrPersonal: false };
  expect(linkRepair({ ...params, chats: new Map([[CHAT, ledger]]) })).toBeUndefined();
});

it('refuses a held row from an epoch where its author was no longer an admin', async () => {
  const { store, run, first } = setup();
  const late = { ...first, entry: { ...first.entry, epoch: 2 } };
  await store.replace(WALLET, 0, [late.entry]);
  const result = await run({ records: [], reverify: () => Promise.resolve(late) });
  expect(result.removals.chats).toEqual([]);
  expect(result.warnings).toMatchObject([{ code: 'W3', recordIds: [RECORD] }]);
});

it.each([null, OTHER])('applies an admin change to %s before a later member winner', async (to) => {
  const { store, run } = setup();
  await run();
  const changed = copy(2, alice, to);
  const member = copy(3, bob);
  const result = await run({ records: [member, changed] });
  expect(result.adds.chats).toEqual([]);
  expect(result.removals.chats).toEqual(
    to ? [{ chatId: to, trusted: true, recordIds: [RECORD] }] : [],
  );
  expect(result.repairs).toEqual(to ? [{ recordId: RECORD, chatSpaceId: to, version: 4 }] : []);
  expect((await store.read(WALLET)).rows).toEqual(to ? [changed.entry] : []);
  expect(result.warnings).not.toContainEqual({
    code: 'W24',
    form: 'link_changed',
    spaceId: WALLET,
    chatId: CHAT,
  });
  if (to)
    expect(result.warnings).toContainEqual({
      code: 'W24',
      form: 'link_changed',
      spaceId: WALLET,
      chatId: to,
    });
});

it('keeps a newer held row over an older untrusted admin copy', async () => {
  const { store, run } = setup();
  const newer = copy(2);
  await run({ records: [newer] });
  const demoted = state(2, [bob], [alice, carol]);
  const result = await run({
    wallet: demoted,
    walletStates: [before, wallet, demoted],
    records: [copy(1, bob, OTHER), copy(3, carol, OTHER)],
    reverify: () => Promise.resolve(newer),
  });
  expect(result.removals.chats).toEqual([{ chatId: CHAT, trusted: true, recordIds: [RECORD] }]);
  expect((await store.read(WALLET)).rows).toEqual([newer.entry]);
});

it('combines trust when a current link and a held link name the same chat', async () => {
  const { run } = setup();
  await run();
  const both = state(2, [alice, bob], [carol]);
  const result = await run({
    wallet: both,
    walletStates: [before, wallet, both],
    records: [copy(2, carol, OTHER), copy(1, bob, CHAT, id(5))],
    chats: new Map([
      [
        CHAT,
        { state: state(2, [bob], [alice]), kinds: ['message'], usedAsWalletOrPersonal: false },
      ],
    ]),
  });
  expect(result.adds.status).toBe('trusted');
  expect(result.removals.status).toBe('untrusted');
  expect(result.removals.chats).toEqual([
    { chatId: CHAT, trusted: false, recordIds: [id(5), RECORD] },
  ]);
});

it('repair ignores older admin stubs and copies that are not verified', () => {
  const { input } = setup();
  const held = copy(2);
  const member = copy(3, bob);
  const unverified: Copy = { ...copy(4, alice, OTHER), reading: { status: 'pending_key' } };
  const params = { ...input, held, records: [member], stubs: [stub(copy(1))] };
  expect(linkRepair(params)).toEqual({ recordId: RECORD, chatSpaceId: CHAT, version: 4 });
  expect(linkRepair({ ...params, records: [member, unverified] })).toEqual({
    recordId: RECORD,
    chatSpaceId: CHAT,
    version: 5,
  });
  for (const to of [null, OTHER])
    expect(linkRepair({ ...params, records: [copy(4, bob), copy(3, alice, to)] })).toBeUndefined();
});
