import * as C from '@moneta/crypto';
import * as S from '@moneta/schema';
import { z } from 'zod';
import { authenticateEntry } from '../local/authorship.js';
import {
  LocalStoreError,
  signedKey,
  type LocalStore,
  type SpaceData,
} from '../local/local-store.js';
import { MemoryLocalStore } from '../local/memory-store.js';
import { applyEntries, type ApplyInput } from './apply-records.js';
import { readPayload } from './payload.js';
import { decideWrite, replayWithFormatHold, writeIfAllowed } from './write-permission.js';

type Session = Omit<ApplyInput, 'entries' | 'cursor' | 'serverMembers'> & {
  deviceId: string;
  signer: C.DeviceKeyStore;
  isRevoked: (id: string) => boolean;
  heldW12?: boolean;
};
const Intent = z.strictObject({
  parent: S.KeyringHead.optional(),
  payload: S.RecordPayload.nullable(),
});
type Intent =
  | z.input<typeof Intent>
  | { schedule: C.KeyringHead }
  | { close: true }
  | { batch: C.Built; removingUsers?: C.UserRef[] };
const locks = new WeakMap<LocalStore, Map<string, Promise<void>>>();
const fail = (code: string): never => {
  throw new LocalStoreError(code);
};
const head = (r: C.RecordEnvelope) => C.keyringHeadOf(C.chainLinkOf(r));
const keyring = new Set(['membership', 'epoch', 'key_share', 'member_list']);
const historical = new Set(['message', 'transaction', 'category', 'budget', 'wallet_meta']);
const equal = (a: Uint8Array, b: Uint8Array) => S.toBase64url(a) === S.toBase64url(b);

export async function enqueueSigned(session: Session, intent: Intent) {
  const { store, spaceId } = session;
  const writes = locks.get(store) ?? new Map<string, Promise<void>>();
  locks.set(store, writes);
  const copy = structuredClone(intent);
  if ('schedule' in copy) z.strictObject({ schedule: S.KeyringHead }).parse(copy);
  if ('close' in copy) z.strictObject({ close: z.literal(true) }).parse(copy);
  if ('batch' in copy) {
    const bytes = z.instanceof(Uint8Array);
    const count = z.int().positive();
    const id = S.KeyringHead.shape.recordId;
    const counters = z.object({ devSeq: count, prevHash: bytes });
    const envelope = counters.extend({
      spaceId: id,
      authorDeviceId: id,
      recordId: z.uuidv7(),
      version: count,
      epoch: z.int().nonnegative(),
      format: count,
      schemaVersion: count,
      nonce: bytes,
      ciphertext: bytes,
      signature: bytes,
    });
    z.strictObject({
      batch: z.object({ records: z.array(envelope), counters }),
      removingUsers: z.array(S.UserRef).optional(),
    }).parse(copy);
  }
  const pending = (writes.get(spaceId) ?? Promise.resolve()).then(() => enqueue(session, copy));
  const done = pending.then(
    () => {},
    () => {},
  );
  writes.set(spaceId, done);
  try {
    return await pending;
  } finally {
    if (writes.get(spaceId) === done) writes.delete(spaceId);
  }
}

async function inspect(s: Session, data: SpaceData) {
  const entries: C.Held[] = [];
  const links: C.HeldEntry[] = [];
  const owners = new Map<string, string>();
  const rows = [];
  const contexts = new Map<string, C.AuthorContext>();
  const revoked = new Set<string>();
  const copies = [
    ...data.winners.values(),
    ...data.evidence,
    ...data.deferred,
    ...data.queue.map((q) => ({ ...q, seq: null })),
  ];
  const known = new Set<string>();
  for (const item of copies.sort((a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity))) {
    const entry = 'stub' in item ? item.stub : item.record;
    const id = signedKey(entry);
    if (known.has(id) || data.rejected.get(id)?.reason === 'equivocation') continue;
    known.add(id);
    const result = await authenticateEntry(entry, s.lookup);
    if (result.status !== 'authenticated') continue;
    const { link, ctx } = result;
    contexts.set(link.authorDeviceId, ctx);
    if (C.isRevoked(ctx.revocation, link.authorDeviceId)) revoked.add(link.authorDeviceId);
    owners.set(link.authorDeviceId, C.memberKey(ctx.author));
    links.push({ link, stub: 'stub' in item });
    if ('record' in item) rows.push(result);
    if (item.seq !== null)
      entries.push(
        'stub' in item
          ? { seq: item.seq, stub: link, author: ctx.author }
          : { seq: item.seq, record: item.record, ctx },
      );
  }
  const isRevokedAbove = (authorDeviceId: string, devSeq: number) => {
    const ctx = contexts.get(authorDeviceId);
    return (
      !!ctx?.revocation &&
      !C.withinRevocationCutoff(ctx.revocation, ctx.author, s.spaceId, { authorDeviceId, devSeq })
    );
  };
  const replay = replayWithFormatHold({
    ...s,
    entries,
    applied: data.appliedHeads,
    isRevokedAbove,
  });
  const tip = [...replay.history.values()].at(-1);
  if (
    !tip?.bundle ||
    replay.status !== 'published' ||
    data.appliedHeads.get(tip.state.epoch)?.hash !== C.keyringHeadOf(tip.record).hash
  )
    return fail('unapplied');
  const opened = new Map<string, S.RecordInner & { payload: S.RecordPayload | null }>();
  for (const row of rows) {
    const keys = replay.history.get(row.entry.epoch)?.bundle;
    const hash = C.keyringHeadOf(row.link).hash;
    const read = readPayload(row, {
      spaceKind: s.spaceKind,
      canWrite: () => true,
      verdict: replay.verdicts.get(hash),
      trustedUmks: [row.ctx.author.umkPub],
      ...(keys ? { keys } : {}),
    });
    if (
      read.status === 'verified' &&
      replay.history.get(row.entry.epoch)?.state.members.has(C.memberKey(row.ctx.author))
    )
      opened.set(hash, read.inner);
  }
  const isRevoked = (id: string) => revoked.has(id) || s.isRevoked(id);
  return { entries, replay, links, owners, tip, opened, keys: tip.bundle, isRevoked };
}

function checkpoint(view: Awaited<ReturnType<typeof inspect>>, s: Session, data: SpaceData) {
  const { tip, owners, links, replay, opened } = view;
  const active = (id: string) => tip.state.members.has(owners.get(id) ?? '') && !view.isRevoked(id);
  const seen = C.seenFor(links, (id) => !active(id));
  const floors = Object.fromEntries(
    Object.entries(C.completeFloors(links, replay.floors)).filter(([id]) => active(id)),
  );
  const checkpoints = links
    .flatMap(({ link }) => {
      const inner = opened.get(C.keyringHeadOf(link).hash);
      return inner?.payload?.kind === 'checkpoint' ? [{ link, inner }] : [];
    })
    .sort((a, b) => a.link.devSeq - b.link.devSeq);
  const immutable = new Set<string>();
  const chain = [...replay.history.values()];
  for (const [i, at] of chain.entries()) {
    const prior = chain[i - 1];
    if (!prior) continue;
    const removed = [...prior.state.members.keys()].filter((k) => !at.state.members.has(k));
    if (!removed.length) continue;
    const extra = C.seenFor(links, (id) => !removed.includes(owners.get(id) ?? ''));
    const matching = checkpoints.filter(
      ({ link, inner }) =>
        link.epoch >= at.state.epoch &&
        !immutable.has(link.recordId) &&
        inner.keyringHead?.hash === replay.pins.get(link.epoch)?.hash,
    );
    const own = matching.filter(({ link }) => link.authorDeviceId === s.deviceId);
    // The remover's first close can have no evidence. A redo needs signed
    // evidence to distinguish it from an ordinary checkpoint update.
    const first = own[0]?.link;
    const remover = at.record.authorDeviceId === s.deviceId;
    if (remover && first?.version === 1) immutable.add(first.recordId);
    for (const { link, inner } of own) {
      if (Object.keys(extra).some((id) => inner.seen[id])) immutable.add(link.recordId);
    }
    const higher = Object.entries(extra).some(([id, n]) =>
      matching.every(({ inner }) => (inner.seen[id] ?? 0) < n),
    );
    if ((remover && !own.some(({ link }) => immutable.has(link.recordId))) || higher)
      return { seen: { ...seen, ...extra }, floors, closing: true, immutable };
  }
  // Evidence and unpushed losers still count for floors, never for parent selection.
  const ordinary = [...data.winners.values()].find(
    ({ record, state }) =>
      state === 'verified' &&
      record.authorDeviceId === s.deviceId &&
      !immutable.has(record.recordId) &&
      opened.get(head(record).hash)?.payload?.kind === 'checkpoint',
  );
  return { seen, floors, closing: false, immutable, ordinary };
}

async function enqueue(s: Session, intent: Intent) {
  const { store, spaceId, deviceId, now } = s;
  z.int().nonnegative().parse(now);
  const data = await store.read(spaceId);
  const counter = data.counters.get(deviceId) ?? fail('new_device_required');
  const view = await inspect(s, data);
  const { entries, replay, keys, tip, links, opened } = view;
  const { epoch } = tip.state;
  const keyringHead = C.keyringHeadOf(tip.record);
  const own = links.filter((e) => e.link.authorDeviceId === deviceId);
  if (
    counter.prevHash.length !== 32 ||
    (!counter.devSeq && !equal(counter.prevHash, C.GENESIS_PREV_HASH)) ||
    own.some(
      ({ link }) =>
        link.devSeq > counter.devSeq ||
        (link.devSeq === counter.devSeq &&
          C.keyringHeadOf(link).hash !== S.toBase64url(counter.prevHash)),
    )
  )
    return fail('new_device_required');
  const { seen, floors, closing, immutable, ordinary } = checkpoint(view, s, data);
  if (counter.devSeq) seen[deviceId] = counter.devSeq;
  const batch = 'batch' in intent ? intent.batch : undefined;
  let request = 'payload' in intent ? Intent.parse(intent) : undefined;
  if ('schedule' in intent) {
    if (intent.schedule.hash !== keyringHead.hash) return fail('unapplied');
    if (ordinary && !C.checkpointDue(ordinary.receivedAt, now, ordinary.record.epoch !== epoch))
      return [];
    request = {
      parent: ordinary && head(ordinary.record),
      payload: { kind: 'checkpoint', floors },
    };
  }
  const parent = request?.parent;
  const current = parent ? data.winners.get(parent.recordId) : undefined;
  const previous = current && opened.get(head(current.record).hash)?.payload;
  let payload = request?.payload ?? null;
  if (
    parent &&
    (immutable.has(parent.recordId) ||
      !current ||
      current.state !== 'verified' ||
      head(current.record).hash !== parent.hash ||
      current.record.version !== parent.version ||
      !previous ||
      keyring.has(previous.kind) ||
      (payload && previous.kind !== payload.kind))
  )
    return fail('stale_parent');
  if ('close' in intent) {
    if (!closing) return fail('no_closing_due');
    payload = { kind: 'checkpoint', floors };
  } else if (closing) return fail('closing_required');
  if (!batch && ((!payload && !parent) || (payload && keyring.has(payload.kind))))
    return fail('invalid_intent');

  if (payload?.kind === 'checkpoint') {
    if (!parent && ordinary) return fail('stale_parent');
    payload = { kind: 'checkpoint', floors };
  }
  const permission = {
    ...s,
    entries,
    replay,
    isRevoked: view.isRevoked,
    epoch,
    ...(parent ? { recordId: parent.recordId } : {}),
    ...('batch' in intent && intent.removingUsers ? { removingUsers: intent.removingUsers } : {}),
  };
  const result = await writeIfAllowed(permission, async () => {
    const recordId = parent?.recordId ?? S.uuidv7();
    const origins = links.filter(({ link }) => link.recordId === recordId && link.version === 1);
    const origin = origins.length === 1 ? origins[0] : undefined;
    const key =
      previous && historical.has(previous.kind)
        ? C.editKeyClass(
            tip.state,
            origin?.link.epoch,
            origin &&
              replay.verdicts.get(C.keyringHeadOf(origin.link).hash)?.state === 'superseded',
          )
        : 'ek';
    const header = {
      spaceId,
      recordId,
      epoch,
      schemaVersion: S.SCHEMA_VERSION,
      authorDeviceId: deviceId,
      version: (parent?.version ?? 0) + 1,
      devSeq: counter.devSeq + 1,
      prevHash: counter.prevHash,
    };
    const records = batch?.records ?? [
      await C.encryptRecord(
        header,
        { payload, deleted: !payload, seen, keyringHead },
        keys[key] ?? fail('missing_key'),
        s.signer,
      ),
    ];
    const last = records.at(-1) ?? fail('empty_batch');
    let next = counter;
    for (const record of records) {
      if (
        record.authorDeviceId !== deviceId ||
        record.spaceId !== spaceId ||
        record.devSeq !== next.devSeq + 1 ||
        !equal(record.prevHash, next.prevHash) ||
        (!parent && data.versions.has(record.recordId))
      )
        return fail('invalid_chain');
      const link = C.chainLinkOf(record);
      next = { devSeq: link.devSeq, prevHash: C.recordHash(link, link.nonce, link.ciphertextHash) };
    }
    if (
      batch &&
      (next.devSeq !== batch.counters.devSeq || !equal(next.prevHash, batch.counters.prevHash))
    )
      return fail('invalid_counter');
    // Preview as incoming rows only in a disposable mirror. Never publish synthetic ordering or pins.
    const scratch = new MemoryLocalStore();
    await scratch.transact(spaceId, (d) => Object.assign(d, structuredClone(data)));
    let seq = entries.reduce((max, e) => Math.max(max, e.seq), 0);
    const preview = await applyEntries({
      ...s,
      store: scratch,
      entries: records.map((record) => ({
        kind: 'row',
        record,
        hints: { seq: ++seq, updatedAt: new Date(now).toISOString(), deletedAt: null },
      })),
    });
    const changes = records.map((record) => {
      const change = preview.changes.find(
        (c) => c.type === 'verified' && signedKey(c.record) === signedKey(record),
      );
      if (
        change?.type !== 'verified' ||
        C.memberKey(change.author) !== C.memberKey(s.self) ||
        change.inner.keyringHead?.hash !== keyringHead.hash
      )
        return fail('invalid_local');
      if (batch) {
        const kind = change.inner.payload?.kind ?? '';
        if (!keyring.has(kind) || ((record === last) !== (kind === 'epoch') && records.length > 1))
          return fail('invalid_batch');
        if (
          Object.keys(seen).length !== Object.keys(change.inner.seen).length ||
          Object.entries(seen).some(([id, n]) => change.inner.seen[id] !== n)
        )
          return fail('invalid_seen');
        seen[deviceId] = record.devSeq;
      }
      return change;
    });
    if (
      permission.removingUsers?.some(
        (user) =>
          !changes.some(
            ({ inner: { payload: p } }) =>
              p?.kind === 'membership' &&
              p.action === 'remove' &&
              C.memberKey(p) === C.memberKey(user) &&
              !preview.replay.history.get(last.epoch)?.state.members.has(C.memberKey(user)),
          ),
      )
    )
      return fail('invalid_removal');
    await store.transact(
      spaceId,
      (d) => {
        if (!decideWrite(permission).allowed) return fail('permission_changed');
        for (const { record, inner } of changes) {
          const { recordId, version, authorDeviceId } = record;
          const old = d.winners.get(recordId);
          if (old && old.seq !== null)
            d.evidence.push({
              kind: 'record',
              record: old.record,
              seq: old.seq,
              receivedAt: old.receivedAt,
            });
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
          d.queue.push({
            record,
            deleted: inner.deleted,
            batchId: batch ? last.recordId : null,
            queuedAt: now,
            attempts: 0,
            notBefore: 0,
            redoneAt: [],
            receipt: null,
          });
        }
        d.counters.set(deviceId, next);
      },
      data.revision,
    );
    return changes;
  });
  if (result.status === 'blocked') return fail(result.decision.blocks[0]?.code ?? 'blocked');
  return result.value;
}
