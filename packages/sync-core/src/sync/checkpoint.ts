import * as C from '@moneta/crypto';
import { KeyringHead } from '@moneta/schema';
import { z } from 'zod';
import { LocalStoreError } from '../local/local-store.js';
import type { ApplyResult } from './apply-records.js';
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
  z.int().nonnegative().parse(s.now);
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

  // Decide against the winning copy under the queue lock, including after a concurrent write.
  const [change] = await enqueueSigned(s, { schedule: C.keyringHeadOf(tip.record) });
  return change;
}
