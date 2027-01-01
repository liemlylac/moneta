import * as C from '@moneta/crypto';
import { KeyringHead, UserRef, Role, toBase64url } from '@moneta/schema';
import type { TrustStore } from '../local/trust-store.js';
import type { DirectoryResult } from '../sync/directory.js';
import {
  deriveObligations,
  type ObligationItem,
  type ObligationView,
  type UserEvidence,
} from '../sync/obligations.js';
import { enqueueSigned } from '../sync/queue.js';
import { decideWrite, type FormatHeldReplay } from '../sync/write-permission.js';

type Session = Parameters<typeof enqueueSigned>[0];
const locks = new WeakMap<object, Map<string, Promise<ObligationItem[]>>>();
type Snapshot = Pick<
  ObligationView,
  'leaves' | 'roleChanges' | 'appliedAt' | 'periodicMs' | 'skippedTip'
> & {
  session: Session;
  replay: FormatHeldReplay;
  entries: C.Held[];
  seen: C.KeyringView['seen'];
  covered: C.Covered;
  evidence: readonly UserEvidence[];
  recipients: readonly { recipient: DirectoryResult['recipient']; binding: C.BundleRecipient }[];
};
type Ports = {
  trust: TrustStore;
  snapshot(spaceId: string): Promise<Snapshot>;
  reachable(): boolean;
  // Drain in chain order, pull and apply; false means backoff or incomplete delivery.
  drain(spaceId: string): Promise<boolean>;
  beforeEnqueue(item: ObligationItem, batch: C.Built): Promise<void>;
};

export function rotationRedoAllowed(
  attempts: number,
  appliedEpoch: number,
  batchEpoch: number,
  redoneAt: readonly number[],
) {
  const history = attempts > 1 ? [...redoneAt, batchEpoch - 1] : redoneAt;
  return C.redoAllowed({ appliedEpoch, redoneAt: history });
}

export function createRotations(p: Ports) {
  const active = new Map<string, Promise<ObligationItem[]>>();
  async function refresh(spaceId: string) {
    const s = await p.snapshot(KeyringHead.shape.recordId.parse(spaceId));
    const { session, replay } = s;
    if (session.spaceId !== spaceId) throw new Error('rotation_space');
    const stored = await p.trust.obligations();
    const { items, done } = deriveObligations(
      { ...s, ...session, kind: session.spaceKind, history: replay.history },
      s.evidence,
      stored,
      session.now,
    );
    for (const id of done) await p.trust.updateObligation(id, () => ({ done: true }));
    for (const { actor: _actor, role: _role, ...item } of items)
      await p.trust.addObligation({
        ...item,
        ...{ attempts: 0, batchId: null, dismissed: false, done: false },
      });
    return { s, items };
  }

  async function run(spaceId: string) {
    let current = await refresh(spaceId);
    while (current.items.some((i) => i.actor === 'self')) {
      const drained = await p.drain(spaceId);
      current = await refresh(spaceId);
      const { s, items } = current;
      const item = items.find((i) => i.actor === 'self');
      if (!drained || !item) break;
      const { session, replay, entries, seen, covered } = s;
      const { deviceId, self, signer, store } = session;
      const { queue, counters } = await store.read(spaceId);
      const tip = [...replay.history.values()].at(-1);
      const counter = counters.get(deviceId);
      if (!tip?.bundle || !counter) break;
      const { state, record: parent } = tip;
      const epoch = state.epoch;
      if (
        queue.some(
          (q) =>
            q.receipt?.seq == null ||
            (q.batchId === q.record.recordId &&
              q.record.epoch > epoch &&
              q.receipt.outcome !== 'refused_stub'),
        )
      )
        break;
      const held = (await p.trust.obligations()).find((o) => o.id === item.id);
      if (!held || held.done) break;
      const previous = queue.find((q) => q.record.recordId === held.batchId);
      if (previous) {
        if (!rotationRedoAllowed(held.attempts, epoch, previous.record.epoch, previous.redoneAt))
          break;
      }
      const removingUsers = item.action === 'remove' ? [UserRef.parse(item.subjectUser)] : [];
      if (!decideWrite({ ...session, entries, replay, epoch, removingUsers }).allowed) break;
      const recipients: C.BundleRecipient[] = [];
      for (const [key, member] of state.members) {
        if (removingUsers.some((u) => C.memberKey(u) === key)) continue;
        const match = s.recipients.filter((r) => C.memberKey(r.binding) === key);
        const pair = match[0];
        if (
          match.length !== 1 ||
          !pair?.recipient ||
          C.memberKey(pair.recipient) !== C.memberKey(member) ||
          toBase64url(pair.recipient.uekPub) !== toBase64url(pair.binding.uekPub)
        )
          return items;
        recipients.push(pair.binding);
      }
      const writer = { store: signer, user: self, deviceId };
      const view = {
        ...{ spaceId, state, parent, ek: tip.bundle.ek },
        ...{ seen, covered, counters: counter, recipients },
      };
      let batch: C.Built;
      if (item.action === 'role') {
        const { role, transition } = await C.buildRoleChange(
          writer,
          view,
          UserRef.parse(item.subjectUser),
          Role.parse(item.role),
        );
        batch = { records: transition.records, counters: transition.counters };
        const batchId = KeyringHead.shape.recordId.parse(batch.records.at(-1)?.recordId);
        await p.beforeEnqueue(structuredClone(item), structuredClone(batch));
        await p.trust.updateObligation(item.id, (o) => ({
          batchId,
          attempts: previous ? o.attempts + 1 : Math.max(1, o.attempts),
        }));
        await enqueueSigned(session, { batch: role, removingUsers });
        if (!(await p.drain(spaceId))) break;
        const queuedRole = (await store.read(spaceId)).queue.find(
          (q) => q.record.recordId === role.records.at(-1)?.recordId,
        );
        if (!queuedRole?.receipt || queuedRole.receipt.outcome !== 'row') break;
      } else {
        const { records, counters } = await C.buildTransition(writer, view, {
          removes: removingUsers,
        });
        batch = { records, counters };
      }
      if (item.action !== 'role') {
        const batchId = KeyringHead.shape.recordId.parse(batch.records.at(-1)?.recordId);
        await p.beforeEnqueue(structuredClone(item), structuredClone(batch));
        await p.trust.updateObligation(item.id, (o) => ({
          batchId,
          attempts: previous ? o.attempts + 1 : Math.max(1, o.attempts),
        }));
      }
      await enqueueSigned(session, { batch, removingUsers });
    }
    return current.items;
  }
  async function runObligations(spaceId: string) {
    KeyringHead.shape.recordId.parse(spaceId);
    const running = active.get(spaceId);
    if (running) return running;
    const store = (await p.snapshot(spaceId)).session.store;
    const bySpace = locks.get(store) ?? new Map<string, Promise<ObligationItem[]>>();
    locks.set(store, bySpace);
    const prior = bySpace.get(spaceId) ?? Promise.resolve();
    const settled = prior
      .catch(() => {})
      .then(async () => {
        try {
          return await run(spaceId);
        } finally {
          active.delete(spaceId);
          if (bySpace.get(spaceId) === settled) bySpace.delete(spaceId);
        }
      });
    bySpace.set(spaceId, settled);
    active.set(spaceId, settled);
    return settled;
  }
  return {
    runObligations,
    async askAdmin(spaceId: string) {
      return (await refresh(spaceId)).items.filter((i) => i.actor === 'ask_admin');
    },
    async prepareWrite(spaceId: string) {
      KeyringHead.shape.recordId.parse(spaceId);
      if (p.reachable() && (await runObligations(spaceId)).some((i) => i.actor === 'self'))
        throw new Error('rotation_pending');
    },
  };
}
