import * as C from '@moneta/crypto';
import { KeyringHead } from '@moneta/schema';
import { z } from 'zod';
import { authenticateEntry } from '../local/authorship.js';
import { LocalStoreError } from '../local/local-store.js';
import type { ApplyResult } from './apply-records.js';
import { readPayload } from './payload.js';
import { enqueueSigned } from './queue.js';

const Trigger = z.enum(['open', 'timer', 'keyring', 'receipt']);
type Session = Parameters<typeof enqueueSigned>[0];

// Call open/timer for opened spaces, keyring after applying a transition (and any
// required close). The trigger itself is never evidence that the head changed.
export async function checkpoint(
  s: Session,
  replay: ApplyResult['replay'],
  trigger: z.infer<typeof Trigger>,
) {
  if (Trigger.parse(trigger) === 'receipt') return;
  const now = z.int().nonnegative().parse(s.now);
  const data = await s.store.read(KeyringHead.shape.recordId.parse(s.spaceId));
  const tip = [...replay.history.values()].at(-1);
  if (
    !tip ||
    replay.status !== 'published' ||
    tip.record.spaceId !== s.spaceId ||
    [...data.appliedHeads.keys()].some((epoch) => epoch > tip.state.epoch) ||
    data.appliedHeads.get(tip.state.epoch)?.hash !== C.keyringHeadOf(tip.record).hash
  )
    throw new LocalStoreError('unapplied');

  // Only the queue knows which signed checkpoints are immutable closes. It
  // rejects those parents and rejects creation when an ordinary copy exists,
  // under the same lock as signing. It also computes seenFor and completeFloors
  // from the current authenticated evidence, ignoring caller-supplied floors.
  const payload = { kind: 'checkpoint' as const, floors: {} };
  async function attempt(parent?: C.KeyringHead) {
    try {
      const [change] = await enqueueSigned(s, { parent, payload });
      return change;
    } catch (error) {
      if (!(error instanceof LocalStoreError && error.code === 'stale_parent')) throw error;
      return undefined;
    }
  }

  for (const { record, state, receivedAt } of data.winners.values()) {
    if (
      state !== 'verified' ||
      record.authorDeviceId !== s.deviceId ||
      !C.checkpointDue(receivedAt, now, record.epoch !== tip.state.epoch)
    )
      continue;
    const epoch = replay.history.get(record.epoch);
    if (!epoch?.bundle) continue;
    const candidate = await authenticateEntry(record, s.lookup);
    if (candidate.status !== 'authenticated') continue;
    const parent = C.keyringHeadOf(candidate.link);
    const read = readPayload(candidate, {
      keys: epoch.bundle,
      spaceKind: s.spaceKind,
      verdict: replay.verdicts.get(parent.hash),
      trustedUmks: [candidate.ctx.author.umkPub],
      canWrite: (user) =>
        C.memberKey(user) === C.memberKey(s.self) && epoch.state.members.has(C.memberKey(user)),
    });
    if (read.status !== 'verified' || read.inner.payload?.kind !== 'checkpoint') continue;
    const change = await attempt(parent);
    if (change) return change;
  }
  return attempt();
}
