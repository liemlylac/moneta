import * as C from '@moneta/crypto';
import * as S from '@moneta/schema';
import { z } from 'zod';
import type { HeldLinks } from '../local/held-links.js';
import { compareCopies } from '../local/ordering.js';
import type { ClientWarning } from '../local/warnings.js';
import {
  chatLinkWarnings,
  resolveChatLink,
  type ChatEvidence,
  type ChatLink,
  type LinkCopy,
} from './linked-chat.js';

type Copy = LinkCopy & { entry: C.RecordEnvelope };
type Stub = { entry: C.StubEnvelope; ctx: { author: C.UserRef } };
type Repair = { recordId: string; chatSpaceId: string; version: number };
type Input = {
  walletId: string;
  wallet: C.KeyringState;
  walletStates: readonly C.KeyringState[];
  self: C.UserRef;
  chats: ReadonlyMap<string, ChatEvidence>;
  chatStates: ReadonlyMap<string, readonly C.KeyringState[]>;
  records: readonly Copy[]; // all verified wallet copies, including known non-link kinds
  stubs: readonly Stub[]; // authenticated stubs
  hints: readonly { spaceId: string; parentSpaceId?: string }[];
  store: HeldLinks;
  // The session runs the ordinary authentication, replay and payload pipeline on this exact envelope.
  reverify: (entry: C.RecordEnvelope) => Promise<Pick<LinkCopy, 'ctx' | 'reading'> | undefined>;
};

const Id = S.KeyringHead.shape.recordId;
const User = z.object(S.UserRef.shape);
const State = z.object({
  epoch: z.number().int().nonnegative(),
  members: z.map(z.string(), User.extend({ role: z.enum(['admin', 'member']) })),
});
const CopyShape = z.object({
  entry: z.object({
    spaceId: Id,
    recordId: Id,
    authorDeviceId: Id,
    version: z.number().int().min(1).max(C.MAX_VERSION),
  }),
  ctx: z.object({ author: User }),
});
const RepairShape = z.object({
  wallet: State,
  self: S.UserRef,
  held: CopyShape,
  records: z.array(CopyShape),
  stubs: z.array(CopyShape),
});
const InputShape = z.object({
  walletId: Id,
  self: S.UserRef,
  wallet: State,
  walletStates: z.array(State),
  chatStates: z.map(Id, z.array(State)),
  records: z.array(CopyShape),
  stubs: z.array(CopyShape),
  hints: z.array(z.object({ spaceId: Id, parentSpaceId: Id.optional() })),
});
const admin = (state: C.KeyringState | undefined, user: C.UserRef) =>
  state?.members.get(C.memberKey(user))?.role === 'admin';
const chatKinds = new Set<S.RecordPayload['kind']>([
  'message',
  'checkpoint',
  'membership',
  'key_share',
  'member_list',
  'epoch',
]);
const administersChat = (
  walletId: string,
  chatId: string,
  evidence: ChatEvidence | undefined,
  user: C.UserRef,
) =>
  chatId !== walletId &&
  evidence &&
  !evidence.usedAsWalletOrPersonal &&
  evidence.kinds.every((kind) => chatKinds.has(kind)) &&
  admin(evidence.state, user);
const live = (copy: LinkCopy) =>
  copy.reading.status === 'verified' && copy.reading.keyClass === 'ek'
    ? S.LinkedChatPayload.safeParse(copy.reading.inner.payload).data
    : undefined;
const deletion = (copy: LinkCopy) =>
  copy.reading.status === 'verified' &&
  copy.reading.keyClass === 'ek' &&
  copy.reading.inner.deleted;
const verified = (copy: LinkCopy) =>
  copy.reading.status === 'verified' && copy.reading.keyClass === 'ek';

function winners(records: readonly Copy[]): Map<string, Copy> {
  const result = new Map<string, Copy>();
  for (const copy of records) {
    const old = result.get(copy.entry.recordId);
    if (!old || compareCopies(copy.entry, old.entry) > 0) result.set(copy.entry.recordId, copy);
  }
  return result;
}

function mergeHeld(link: ChatLink, held: ChatLink): ChatLink {
  const chats = new Map(link.chats.map((chat) => [chat.chatId, { ...chat }]));
  for (const chat of held.chats) {
    const old = chats.get(chat.chatId);
    if (old) {
      old.trusted &&= chat.trusted;
      old.recordIds = [...new Set([...old.recordIds, ...chat.recordIds])];
    } else chats.set(chat.chatId, chat);
  }
  const all = [...chats.values()];
  return {
    ...link,
    chats: all,
    status:
      all.length > 1 ? 'conflict' : all[0] ? (all[0].trusted ? 'trusted' : 'untrusted') : 'none',
  };
}

export function linkRepair(input: {
  wallet: C.KeyringState;
  self: C.UserRef;
  chats: ReadonlyMap<string, ChatEvidence>;
  held: Copy;
  records: readonly Copy[];
  stubs: readonly Stub[];
}): Repair | undefined {
  RepairShape.parse(input);
  const { wallet, self, chats, held, records, stubs } = input;
  const payload = live(held);
  if (
    !payload ||
    !admin(wallet, self) ||
    !administersChat(held.entry.spaceId, payload.chatSpaceId, chats.get(payload.chatSpaceId), self)
  )
    return undefined;
  const same = (copy: LinkCopy['entry']) =>
    copy.spaceId === held.entry.spaceId && copy.recordId === held.entry.recordId;
  const verifiedRecords = records.filter((r) => same(r.entry) && verified(r));
  const winner = winners([held, ...verifiedRecords]).get(held.entry.recordId);
  if (!winner || admin(wallet, winner.ctx.author)) return undefined;
  if (
    [...verifiedRecords, ...stubs].some(
      ({ entry, ctx }) =>
        same(entry) && compareCopies(entry, held.entry) > 0 && admin(wallet, ctx.author),
    )
  )
    return undefined;
  const latest = Math.max(
    held.entry.version,
    ...records.filter((r) => same(r.entry)).map((r) => r.entry.version),
    ...stubs.filter((s) => same(s.entry)).map((s) => s.entry.version),
  );
  if (latest >= C.MAX_VERSION) return undefined;
  return { recordId: held.entry.recordId, chatSpaceId: payload.chatSpaceId, version: latest + 1 };
}

export async function effectiveChatLinks(input: Input): Promise<{
  adds: ChatLink;
  removals: ChatLink;
  warnings: ClientWarning[];
  repairs: Repair[];
}> {
  InputShape.parse(input);
  const { walletId, wallet, walletStates, self, chats, store, stubs } = input;
  const snapshot = await store.read(walletId);
  const held = new Map<string, Copy>();
  const invalid: string[] = [];
  const warnings: ClientWarning[] = [];
  const historical = [...walletStates, wallet];
  for (const entry of snapshot.rows) {
    const read = await input.reverify(entry);
    const copy = read && { entry, ctx: read.ctx, reading: read.reading };
    const payload = copy && live(copy);
    const evidence = payload && chats.get(payload.chatSpaceId);
    const chatStates = payload
      ? [...(input.chatStates.get(payload.chatSpaceId) ?? []), evidence?.state]
      : [];
    if (
      !copy ||
      entry.spaceId !== walletId ||
      !payload ||
      !historical.some((state) => state.epoch >= entry.epoch && admin(state, copy.ctx.author)) ||
      !chatStates.some((state) => admin(state, copy.ctx.author))
    ) {
      invalid.push(entry.recordId);
      continue;
    }
    held.set(entry.recordId, copy);
  }
  if (invalid.length)
    warnings.push({
      code: 'W3',
      spaceId: walletId,
      count: invalid.length,
      recordIds: invalid,
      reasons: ['invalid_held_link'],
    });
  const walletRecords = input.records.filter(
    (copy) => copy.entry.spaceId === walletId && copy.reading.status === 'verified',
  );
  const records = walletRecords.filter(verified);
  // Include the held copy in conflict ordering even when the mirror no longer has it.
  const all = [...held.values(), ...records];
  const known = new Set(all.filter(live).map((copy) => copy.entry.recordId));
  const winning = winners(all);
  const linkCopies = [...winning.values()].filter((copy) => known.has(copy.entry.recordId));
  const current = resolveChatLink({ walletId, wallet, records: linkCopies, chats });
  const hash = (copy: Copy) => C.keyringHeadOf(C.chainLinkOf(copy.entry)).hash;
  const liveHashes = new Set(records.map(hash));
  const adds = resolveChatLink({
    walletId,
    wallet,
    records: linkCopies.filter((copy) => liveHashes.has(hash(copy))),
    chats,
  });
  const next = new Map(snapshot.rows.map((row) => [row.recordId, row]));
  const repairs: Repair[] = [];
  const recovered = new Set<string>();
  let removals = current;
  const adminCopies = winners(all.filter((copy) => admin(wallet, copy.ctx.author)));
  for (const winner of linkCopies) {
    const { recordId } = winner.entry;
    const copy = adminCopies.get(recordId);
    if (!copy || (!held.has(recordId) && copy !== winner)) continue;
    const link =
      copy === winner ? current : resolveChatLink({ walletId, wallet, records: [copy], chats });
    const trusted = link.chats.some((chat) => chat.trusted && chat.recordIds.includes(recordId));
    const old = next.get(recordId);
    const order = old ? compareCopies(copy.entry, old) : 1;
    if (trusted && order >= 0) {
      next.set(recordId, copy.entry);
      held.set(recordId, copy);
    } else if (old && (order > 0 || (order === 0 && deletion(copy)))) {
      next.delete(recordId);
      held.delete(recordId);
    }
  }
  for (const copy of linkCopies) {
    const { recordId } = copy.entry;
    if (admin(wallet, copy.ctx.author)) continue;
    const before = held.get(recordId);
    if (!before) continue;
    const prior = historical.find(
      (state) => state.epoch >= before.entry.epoch && admin(state, before.ctx.author),
    );
    if (!prior) continue;
    const heldLink = resolveChatLink({ walletId, wallet: prior, records: [before], chats });
    removals = mergeHeld(removals, heldLink);
    if (heldLink.chats.length) recovered.add(recordId);
    for (const chat of heldLink.chats)
      warnings.push({ code: 'W24', form: 'link_changed', spaceId: walletId, chatId: chat.chatId });
    const repair = linkRepair({ wallet, self, chats, held: before, records: walletRecords, stubs });
    if (repair) repairs.push(repair);
  }
  const candidates = [
    ...new Set(
      input.hints
        .filter(
          (hint) =>
            hint.parentSpaceId === walletId &&
            administersChat(walletId, hint.spaceId, chats.get(hint.spaceId), self),
        )
        .map((hint) => hint.spaceId),
    ),
  ];
  const unknownDeletedIds =
    removals.chats.length === 0 && held.size === 0 && candidates.length > 0
      ? [...winners(walletRecords).values()]
          .filter(
            (copy) =>
              deletion(copy) &&
              !admin(wallet, copy.ctx.author) &&
              !walletRecords.some(
                (other) =>
                  other.entry.recordId === copy.entry.recordId &&
                  compareCopies(other.entry, copy.entry) < 0 &&
                  other.reading.status === 'verified' &&
                  other.reading.inner.payload !== null,
              ),
          )
          .map((copy) => copy.entry.recordId)
      : [];
  const warningLink = {
    ...removals,
    ignoredRecordIds: [
      ...new Set([
        ...removals.ignoredRecordIds.filter((id) => !recovered.has(id)),
        ...unknownDeletedIds,
      ]),
    ],
  };
  warnings.push(
    ...chatLinkWarnings({
      walletId,
      walletStates,
      chats,
      link: warningLink,
      candidateChatIds: candidates,
    }),
  );
  await store.replace(walletId, snapshot.revision, [...next.values()]);
  return { adds, removals, warnings, repairs };
}
