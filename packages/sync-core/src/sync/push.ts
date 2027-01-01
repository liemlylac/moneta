import * as C from '@moneta/crypto';
import { MAX_PUSH_RECORDS, PushResult } from '@moneta/protocol';
import * as S from '@moneta/schema';
import { z } from 'zod';
import { RequestError } from '../client/request.js';
import { authenticateEntry } from '../local/authorship.js';
import { signedKey, type QueuedCopy as Copy, type SpaceData } from '../local/local-store.js';
import { nextRetryAt } from '../local/retry-delay.js';
import type { ClientWarning } from '../local/warnings.js';
import type { ApplyResult } from './apply-records.js';
import { readPayload } from './payload.js';
import { isPushPending, reconcilePush } from './push-result.js';
import type { enqueueSigned } from './queue.js';
import { encodeBatch } from './wire-pages.js';
import { decideWrite } from './write-permission.js';

// Internal, verified pull snapshot. Entries are exactly the input to replay, never wire data.
// The membership writer supplies the still-valid change and current trusted recipients.
type Snapshot = Pick<ApplyResult, 'replay' | 'judged'> & {
  revision: number;
  entries: readonly C.Held[];
  closingDue: boolean;
  transition?: (
    batch: readonly Copy[],
  ) => (Pick<C.KeyringView, 'recipients' | 'covered'> & { change: C.KeyringChange }) | undefined;
  losing?: (head: C.KeyringHead) => C.EpochPayload | undefined;
};
type Options = Omit<Parameters<typeof enqueueSigned>[0], 'now'> & {
  clock: () => number;
  baseMs: number;
  capMs: number;
  limits?: Parameters<typeof encodeBatch>[2];
  push: (spaceId: string, copies: readonly Copy[]) => Promise<{ response: unknown }>;
  pull: () => Promise<Snapshot>;
  discard?: ReadonlySet<string>; // signedKey, never an unversioned record id
  judged?: ApplyResult['judged'];
};
const key = (q: Copy) => signedKey(q.record);
const own = (d: SpaceData, id: string) =>
  d.queue
    .filter((q) => q.record.authorDeviceId === id)
    .sort((a, b) => a.record.devSeq - b.record.devSeq);
const refused = (q: Copy) => q.receipt?.outcome === 'refused_stub';
function groups(queue: Copy[]) {
  const batches = new Map<string, Copy[]>();
  const result: Copy[][] = [];
  for (const q of queue) {
    const batch = q.batchId && batches.get(q.batchId);
    if (batch) batch.push(q);
    else {
      const group = [q];
      result.push(group);
      if (q.batchId) batches.set(q.batchId, group);
    }
  }
  return result;
}
async function recover(o: Options, judged: Options['judged']) {
  const d = await o.store.read(o.spaceId);
  const rows = new Map<string, number>();
  for (const w of d.winners.values())
    if (w.state === 'verified' && w.seq !== null) rows.set(signedKey(w.record), w.seq);
  for (const copies of judged?.values() ?? [])
    for (const c of copies) rows.set(signedKey(c.record), c.seq);
  const accepted = new Map<string, number>();
  for (const group of groups(own(d, o.deviceId))) {
    if (group.every((q) => isPushPending(q) && rows.has(key(q))))
      for (const q of group) accepted.set(key(q), rows.get(key(q)) as number);
  }
  if (accepted.size)
    await o.store.transact(
      o.spaceId,
      (draft) => {
        for (const q of draft.queue) {
          const seq = accepted.get(key(q));
          if (seq === undefined) continue;
          q.receipt = { outcome: 'row', seq, reason: null };
          const w = draft.winners.get(q.record.recordId);
          if (w && signedKey(w.record) === key(q)) w.dirty = false;
        }
      },
      d.revision,
    );
}
async function deliver(o: Options) {
  const { spaceId, store, limits } = o;
  const queue = own(await store.read(spaceId), o.deviceId);
  const batches: Copy[][] = [];
  const max = limits?.maxRecordsPerPush ?? MAX_PUSH_RECORDS;
  for (const group of groups(queue)) {
    if (!group.every((q) => isPushPending(q) && q.notBefore <= o.clock())) continue;
    try {
      encodeBatch(group, spaceId, limits);
    } catch {
      await delay(o, group, 0);
      continue;
    }
    const last = batches.at(-1);
    if (!group[0]?.batchId && last && !last[0]?.batchId && last.length < max) last.push(...group);
    else batches.push(group);
  }
  for (const [index, batch] of batches.entries()) {
    const request = encodeBatch(batch, spaceId, limits);
    let reply: unknown;
    try {
      reply = (await o.push(spaceId, structuredClone(batch))).response;
    } catch (e) {
      const details = e instanceof RequestError ? e.details : undefined;
      const seconds = z
        .int()
        .min(0)
        .max(999999999)
        .parse(details?.retryAfterSeconds ?? 0);
      await delay(o, batches.slice(index).flat(), seconds * 1000);
      if (
        e instanceof RequestError &&
        (details?.retryable === false ||
          e.failure === 'session_rejected' ||
          e.failure === 'no_session')
      )
        throw e;
      return;
    }
    // Never receipt only part of a transition, even on a correlated reply.
    const parsed = PushResult.safeParse(reply);
    if (
      batch[0]?.batchId &&
      parsed.success &&
      new Set(parsed.data.results.map((r) => r.outcome)).size > 1
    )
      reply = null;
    const result = await reconcilePush(store, { spaceId, request }, reply);
    if (result.status !== 'applied' || parsed.data?.results.some((r) => r.outcome === 'refused'))
      await delay(o, batch, 0);
  }
}
async function delay(o: Options, batch: Copy[], minimum: number) {
  const ids = new Set(batch.map(key));
  const now = o.clock();
  await o.store.transact(o.spaceId, (d) => {
    for (const q of d.queue)
      if (isPushPending(q) && ids.has(key(q))) {
        q.notBefore = Math.max(
          q.notBefore,
          nextRetryAt(now, ++q.attempts, o.baseMs, o.capMs, minimum),
        );
      }
  });
}
async function repair(o: Options, s: Snapshot, warnings: ClientWarning[]) {
  const { store, spaceId, deviceId, self, signer } = o;
  const d = await store.read(spaceId);
  const { entries, replay } = s;
  const applied = [...replay.history.values()];
  const tip = applied.at(-1);
  const initial = d.counters.get(deviceId);
  if (
    !tip?.bundle ||
    !initial ||
    s.revision !== d.revision ||
    s.closingDue ||
    replay.status !== 'published' ||
    d.appliedHeads.get(tip.state.epoch)?.hash !== C.keyringHeadOf(tip.record).hash ||
    (d.appliedHeads.size && [...d.appliedHeads.keys()].some((e) => e > tip.state.epoch))
  )
    return;
  const epoch = tip.state.epoch;
  const bundle = tip.bundle;
  const queue = own(d, deviceId);
  const links: C.HeldEntry[] = [];
  const owners = new Map<string, string>();
  const active = new Set<string>();
  for (const h of entries) {
    const link = 'stub' in h ? h.stub : C.chainLinkOf(h.record);
    const user = 'stub' in h ? h.author : h.ctx.author;
    owners.set(link.authorDeviceId, C.memberKey(user));
    links.push({ link, stub: 'stub' in h });
    if (tip.state.members.has(C.memberKey(user)) && !o.isRevoked(link.authorDeviceId))
      active.add(link.authorDeviceId);
  }
  const authenticated = new Map<string, Awaited<ReturnType<typeof authenticateEntry>>>();
  for (const q of queue) {
    const a = await authenticateEntry(q.record, o.lookup);
    if (
      a.status !== 'authenticated' ||
      C.memberKey(a.ctx.author) !== C.memberKey(self) ||
      C.isRevoked(a.ctx.revocation, deviceId) ||
      d.rejected.has(key(q))
    )
      return;
    authenticated.set(key(q), a);
    links.push({ link: a.link, stub: false });
  }
  const mine = links.filter((h) => h.link.authorDeviceId === deviceId);
  if (
    !mine.some((h) => h.link.devSeq === initial.devSeq) ||
    mine.some(
      ({ link }) =>
        link.devSeq > initial.devSeq ||
        (link.devSeq === initial.devSeq &&
          C.keyringHeadOf(link).hash !== S.toBase64url(initial.prevHash)),
    )
  )
    return;
  const seen = C.seenFor(links, (id) => !active.has(id));
  let counters = initial;
  const writer = { deviceId, user: self, store: signer };
  const view = () => ({
    spaceId,
    counters,
    seen: { ...seen, [deviceId]: counters.devSeq },
    parent: tip.record,
    state: tip.state,
    ek: bundle.ek,
  });
  const guards: Parameters<typeof decideWrite>[0][] = [];
  function allowed(recordId: string, removingUsers?: readonly C.UserRef[]) {
    const guard = {
      ...o,
      entries,
      replay,
      epoch,
      recordId,
      heldW12: true,
      ...(removingUsers ? { removingUsers } : {}),
    };
    if (!decideWrite(guard).allowed) return false;
    guards.push(guard);
    return true;
  }
  const now = o.clock();
  const append = (
    record: C.RecordEnvelope,
    deleted: boolean,
    redoneAt: number[],
    batchId: string | null = null,
    preserveWinner = false,
  ) => {
    const { recordId, version, authorDeviceId } = record;
    const old = d.winners.get(recordId);
    if (old?.seq != null)
      d.evidence.push({
        kind: 'record',
        record: old.record,
        seq: old.seq,
        receivedAt: old.receivedAt,
      });
    d.queue.push({
      record,
      deleted,
      batchId,
      queuedAt: now,
      attempts: 0,
      notBefore: 0,
      redoneAt,
      receipt: null,
    });
    if (!preserveWinner) {
      d.winners.set(recordId, {
        record,
        dirty: true,
        state: 'verified',
        seq: null,
        receivedAt: now,
        updatedAt: null,
        deletedAt: null,
      });
      d.versions.set(recordId, { version, authorDeviceId });
    }
    const link = C.chainLinkOf(record);
    counters = {
      devSeq: record.devSeq,
      prevHash: C.recordHash(link, link.nonce, link.ciphertextHash),
    };
  };
  const last = new Map(queue.map((q) => [q.record.recordId, q]));
  for (const group of groups(queue)) {
    const q = group.at(-1);
    if (!q || group.some(isPushPending)) continue;
    const { record, redoneAt } = q;
    const { recordId } = record;
    const discard = o.discard?.has(key(q)) === true;
    const canRedo = C.redoAllowed({ appliedEpoch: epoch, redoneAt });
    const transitionVersionOne = queue.some(
      (copy) =>
        copy.record.recordId === recordId && copy.record.version === 1 && copy.batchId !== null,
    );
    if (
      last.get(recordId) === q &&
      q.deleted &&
      record.version >= 2 &&
      transitionVersionOne &&
      refused(q)
    ) {
      if (!C.redoAllowed({ appliedEpoch: epoch, redoneAt, afterEpoch: record.epoch })) continue;
      if (!active.has(deviceId) || !allowed(recordId)) continue;
      const prior = authenticated.get(key(q));
      const priorEk =
        replay.history.get(record.epoch)?.bundle?.ek ?? o.knownKeys?.get(record.epoch)?.ek;
      if (prior?.status !== 'authenticated' || !priorEk || q.receipt?.seq == null) continue;
      const atPrior = replay.history.get(record.epoch);
      const retry = {
        ctx: {
          ...prior.ctx,
          canWrite: (author: C.UserRef) =>
            atPrior?.state.members.has(C.memberKey(author)) === true && !o.isRevoked(deviceId),
        },
        priorEk,
        receipt: { outcome: 'refused_stub' as const, seq: q.receipt.seq },
      };
      const built = await C.buildWithdrawal(writer, view(), record, retry);
      for (const next of built.records) append(next, true, [], null, true);
      continue;
    }
    if (q.batchId) {
      if (
        !group.every(refused) ||
        !group.every((c) => c.record.version === 1 && allowed(c.record.recordId))
      )
        continue;
      if (
        group.some(
          (c) =>
            (d.versions.get(c.record.recordId)?.version ?? 1) > 1 &&
            last.get(c.record.recordId) === c,
        )
      )
        continue;
      for (const c of group) {
        if (last.get(c.record.recordId) !== c) continue;
        if (s.judged.get(c.record.recordId)?.some((row) => signedKey(row.record) === key(c)))
          warnings.push({
            code: 'W22',
            spaceId,
            deviceIds: [deviceId],
            recordIds: [c.record.recordId],
          });
        const built = await C.buildWithdrawal(writer, view(), c.record);
        for (const r of built.records) append(r, true, [], null, true);
      }
      // A withdrawal never needs its own redo budget. Its history marks the replacement batch committed with it.
      const withdrawal = d.queue.find(
        (c) =>
          c.record.recordId === recordId &&
          c.record.version >= 2 &&
          c.record.authorDeviceId === deviceId,
      );
      if (
        !withdrawal ||
        withdrawal.redoneAt.length ||
        discard ||
        !canRedo ||
        tip.state.members.get(C.memberKey(self))?.role !== 'admin'
      )
        continue;
      const plan = s.transition?.(group);
      if (!plan || !allowed(recordId, plan.change.removes)) continue;
      const built = await C.buildTransition(
        writer,
        {
          ...view(),
          recipients: plan.recipients,
          ...(plan.covered ? { covered: plan.covered } : {}),
        },
        plan.change,
      );
      const id = built.records.at(-1)?.recordId;
      if (!id) throw new Error('empty_transition');
      withdrawal.redoneAt.push(epoch);
      for (const r of built.records) append(r, false, [...redoneAt, epoch], id);
      continue;
    }
    if (last.get(recordId) !== q || (!refused(q) && !discard) || !canRedo || !allowed(recordId))
      continue;
    if (queue.some((c) => c.batchId && c.record.recordId === recordId)) continue;
    const a = authenticated.get(key(q));
    if (a?.status !== 'authenticated') continue;
    const at = replay.history.get(record.epoch);
    const open = (keys?: C.Bundle) =>
      readPayload(a, {
        spaceKind: o.spaceKind,
        canWrite: () => true,
        verdict: undefined,
        trustedUmks: [a.ctx.author.umkPub],
        ...(keys ? { keys } : {}),
      });
    let read = open(at?.bundle);
    const lost = o.knownKeys?.get(record.epoch);
    if (read.status !== 'verified' && lost) read = open(lost);
    if (read.status !== 'verified' || !read.inner.keyringHead) continue;
    const head = read.inner.keyringHead;
    const losing =
      at && head.hash === C.keyringHeadOf(at.record).hash ? undefined : s.losing?.(head);
    if (!losing && (!at || head.hash !== C.keyringHeadOf(at.record).hash)) continue;
    const origins = new Map(
      links
        .filter((h) => h.link.recordId === recordId)
        .filter((h) => h.link.version === 1)
        .map((h) => [C.keyringHeadOf(h.link).hash, h.link.epoch]),
    );
    const kind =
      read.inner.payload?.kind ??
      s.judged.get(recordId)?.find((c) => c.inner.payload)?.inner.payload?.kind ??
      'deleted';
    const target = C.rewriteTarget(
      {
        epoch: record.epoch,
        originEpoch: origins.size === 1 ? [...origins.values()][0] : undefined,
        kind,
        keyring: false,
        ...(losing ? { losing } : {}),
      },
      applied,
    );
    if (target.kind === 'wait') {
      warnings.push({ code: 'W18', spaceId, recordId });
      continue;
    }
    if (target.kind !== 'rewrite') continue;
    let payload = discard ? null : read.inner.payload;
    const current = view();
    if (payload?.kind === 'checkpoint') {
      const floors = Object.fromEntries(
        Object.entries(C.completeFloors(links, replay.floors)).filter(([id]) => active.has(id)),
      );
      payload = { kind: 'checkpoint', floors };
      for (const [id, n] of Object.entries(read.inner.seen))
        if (!active.has(id) && !at?.state.members.has(owners.get(id) ?? ''))
          current.seen[id] = Math.max(current.seen[id] ?? 0, n);
    }
    // The refusal is an authenticated signed copy, but its served/authenticated links do not
    // establish a valid version chain. Only the verified local guard and this refused version count.
    const version = Math.max(d.versions.get(recordId)?.version ?? 0, record.version) + 1;
    const encryptionKey = bundle[target.keyClass];
    if (!encryptionKey) continue;
    const next = await C.encryptRecord(
      {
        spaceId,
        recordId,
        authorDeviceId: deviceId,
        epoch,
        version,
        schemaVersion: S.SCHEMA_VERSION,
        devSeq: counters.devSeq + 1,
        prevHash: counters.prevHash,
      },
      {
        payload,
        deleted: payload === null,
        seen: current.seen,
        keyringHead: C.keyringHeadOf(tip.record),
      },
      encryptionKey,
      signer,
    );
    append(next, payload === null, [...redoneAt, epoch]);
  }
  if (counters === initial) return;
  d.counters.set(deviceId, counters);
  await store.transact(
    spaceId,
    (draft) => {
      if (guards.every((g) => decideWrite(g).allowed)) Object.assign(draft, d);
    },
    d.revision,
  );
}
export async function pushPending(o: Options) {
  const warnings: ClientWarning[] = [];
  await recover(o, o.judged);
  await deliver(o);
  const read = async () => own(await o.store.read(o.spaceId), o.deviceId);
  const queue = await read();
  const latest = new Map(queue.map((q) => [q.record.recordId, q]));
  if (
    queue.some((q) => {
      const tail = latest.get(q.record.recordId);
      if (tail === q && q.deleted && q.record.version >= 2 && refused(q)) return true;
      if (q.batchId)
        return (
          refused(q) && q.batchId === q.record.recordId && (tail === q || !tail?.redoneAt.length)
        );
      if (
        tail !== q ||
        isPushPending(q) ||
        queue.some((c) => c.batchId && c.record.recordId === q.record.recordId)
      )
        return false;
      return refused(q) || o.discard?.has(key(q));
    })
  ) {
    const snapshot = await o.pull();
    await repair(o, snapshot, warnings);
    await recover(o, snapshot.judged);
  }
  const held = new Set<string>();
  for (const q of await read()) {
    if (refused(q) || (isPushPending(q) && q.attempts)) held.add(q.record.recordId);
    else if (!isPushPending(q)) held.delete(q.record.recordId);
  }
  for (const recordId of held) warnings.push({ code: 'W12', spaceId: o.spaceId, recordId });
  return warnings;
}
