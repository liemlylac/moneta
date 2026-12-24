import * as C from '@moneta/crypto';
import * as S from '@moneta/schema';
import { z } from 'zod';
import type { ClientWarning } from '../local/warnings.js';
import { readPayload } from './payload.js';

type Kind = S.RecordPayload['kind'];
type ReadOptions = Parameters<typeof readPayload>[1];

// Structurally an `AuthenticatedEntry` plus its `readPayload` result.
export type LinkCopy = {
  entry: { spaceId: string; recordId: string; version: number; authorDeviceId: string };
  ctx: { author: C.UserRef };
  reading: ReturnType<typeof readPayload>;
};
export type ChatEvidence = {
  state?: C.KeyringState | undefined; // applied state; absent until genesis or the admitting transition applies
  kinds: readonly Kind[]; // from `verifiedKind`, never from the kind the server served
  usedAsWalletOrPersonal: boolean;
};
export type NamedChat = { chatId: string; trusted: boolean; recordIds: string[] };
export type ChatLink = {
  status: 'none' | 'trusted' | 'untrusted' | 'conflict';
  chats: NamedChat[];
  ignoredRecordIds: string[]; // winning versions by a non-admin: they name no chat (rule 8)
};

const Id = S.KeyringHead.shape.recordId;
const User = z.object({ userId: z.string(), serverName: z.string() });
const State = z.object({
  epoch: z.number().int().min(0), // an unapplied state is absent, never empty
  members: z.map(z.string(), User.extend({ role: z.enum(['admin', 'member']) })),
});
const Chats = z.map(
  Id,
  z.object({
    state: State.optional(),
    kinds: z.array(z.enum(S.RECORD_KINDS)),
    usedAsWalletOrPersonal: z.boolean(),
  }),
);
const Copy = z.object({
  entry: z.object({
    spaceId: Id,
    recordId: Id,
    version: z.number().int().min(1),
    authorDeviceId: Id,
  }),
  ctx: z.object({ author: User }),
  reading: z.object({ status: z.string() }),
});
const ResolveInput = z.object({
  walletId: Id,
  wallet: State,
  records: z.array(Copy),
  chats: Chats,
});
const WarningInput = z.object({
  walletId: Id,
  walletStates: z.array(State),
  chats: Chats,
  candidateChatIds: z.array(Id).optional(),
});

const CHAT_KINDS: ReadonlySet<Kind> = new Set([
  'message',
  'checkpoint',
  'membership',
  'key_share',
  'member_list',
  'epoch',
]);

// Read under every space kind, so a lying server cannot hide what a space really holds.
export function verifiedKind(
  candidate: Parameters<typeof readPayload>[0],
  options: Omit<ReadOptions, 'spaceKind'>,
): Kind | undefined {
  for (const spaceKind of ['chat', 'ledger', 'personal'] as const) {
    const reading = readPayload(candidate, { ...options, spaceKind });
    if (reading.status === 'verified') return reading.inner.payload?.kind;
  }
  return undefined;
}

const isAdmin = (state: C.KeyringState | undefined, user: C.UserRef) =>
  state?.members.get(C.memberKey(user))?.role === 'admin';

const isWalletCopy = (walletId: string, { entry, reading }: LinkCopy) =>
  entry.spaceId === walletId && reading.status === 'verified' && reading.keyClass === 'ek';

// sync-protocol § Conflicts
const beats = (a: LinkCopy['entry'], b: LinkCopy['entry']) =>
  a.version === b.version ? a.authorDeviceId < b.authorDeviceId : a.version > b.version;

function winningCopies(copies: readonly LinkCopy[]): LinkCopy[] {
  const winners = new Map<string, LinkCopy>();
  for (const copy of copies) {
    const held = winners.get(copy.entry.recordId);
    if (!held || beats(copy.entry, held.entry)) winners.set(copy.entry.recordId, copy);
  }
  return [...winners.values()];
}

function namedChat({ reading }: LinkCopy): string | undefined {
  if (reading.status !== 'verified') return undefined;
  // A deletion's payload is null, so it names nothing.
  return S.LinkedChatPayload.safeParse(reading.inner.payload).data?.chatSpaceId;
}

const isChatOf = (walletId: string, chatId: string, evidence: ChatEvidence) =>
  chatId !== walletId &&
  !evidence.usedAsWalletOrPersonal &&
  evidence.kinds.every((kind) => CHAT_KINDS.has(kind));

export function resolveChatLink(input: {
  walletId: string;
  wallet: C.KeyringState;
  records: readonly LinkCopy[];
  chats: ReadonlyMap<string, ChatEvidence>;
}): ChatLink {
  ResolveInput.parse(input);
  const { walletId, wallet, records, chats } = input;
  const trusts = (chatId: string, author: C.UserRef) => {
    const evidence = chats.get(chatId);
    if (!evidence || !isAdmin(evidence.state, author)) return false;
    return isChatOf(walletId, chatId, evidence);
  };
  const named = new Map<string, NamedChat>();
  const ignoredRecordIds: string[] = [];
  for (const copy of winningCopies(records.filter((r) => isWalletCopy(walletId, r)))) {
    const { recordId } = copy.entry;
    if (!isAdmin(wallet, copy.ctx.author)) {
      ignoredRecordIds.push(recordId);
      continue;
    }
    const chatId = namedChat(copy);
    if (chatId === undefined) continue;
    const link = named.get(chatId) ?? { chatId, trusted: true, recordIds: [] };
    link.trusted &&= trusts(chatId, copy.ctx.author);
    link.recordIds.push(recordId);
    named.set(chatId, link);
  }
  const links = [...named.values()];
  const [first, second] = links;
  const single = first?.trusted ? 'trusted' : 'untrusted';
  const status = !first ? 'none' : second ? 'conflict' : single;
  return { status, chats: links, ignoredRecordIds };
}

function removedMembers(states: readonly C.KeyringState[]): C.UserRef[] {
  const ordered = [...states].sort((a, b) => a.epoch - b.epoch);
  const current = ordered.at(-1)?.members;
  const ever = new Map(ordered.flatMap((state) => [...state.members]));
  return [...ever].filter(([key]) => !current?.has(key)).map(([, member]) => member);
}

export function chatLinkWarnings(input: {
  walletId: string;
  walletStates: readonly C.KeyringState[]; // every applied state the client holds
  link: ChatLink;
  chats: ReadonlyMap<string, ChatEvidence>;
  candidateChatIds?: readonly string[]; // `parentSpaceId` hints, only listed for the user to pick
}): ClientWarning[] {
  WarningInput.parse(input);
  const { walletId, walletStates, link, chats, candidateChatIds = [] } = input;
  const warning = { code: 'W24', form: 'can_still_read', spaceId: walletId } as const;
  return removedMembers(walletStates).flatMap((user) => {
    const userId = `${user.userId}:${user.serverName}`;
    // A chat whose members are unknown may still be read by the removed user.
    const keeps = ({ chatId }: NamedChat) =>
      chats.get(chatId)?.state?.members.has(C.memberKey(user)) ?? true;
    const warnings: ClientWarning[] = link.chats.filter(keeps).map(({ chatId }) => ({
      ...warning,
      ...{ userId, chatId, candidateChatIds: [], linkChangedByNonAdmin: false },
    }));
    if (link.ignoredRecordIds.length > 0) {
      const hinted = [...candidateChatIds];
      const unnamed = { userId, candidateChatIds: hinted, linkChangedByNonAdmin: true };
      warnings.push({ ...warning, ...unnamed });
    }
    return warnings;
  });
}
