import { keyringHeadOf, memberKey } from '@moneta/crypto';
import type { AppliedEpoch, SignedRotation, UserRef, Verdict } from '@moneta/crypto';
import type { RevocationIndex } from '@moneta/crypto';
import { DeviceCert, KeyringHead, Role, UserRef as UserRefSchema } from '@moneta/schema';
import { z } from 'zod';
import type { Obligation } from '../local/trust-store.js';

const PERIODIC_MS = 7 * 24 * 60 * 60 * 1000;

const uuid = KeyringHead.shape.recordId;
const epoch = z.number().int().nonnegative();
const time = z.number().nonnegative();
const record = { recordId: uuid, epoch };
const userOf = (u: UserRef): UserRef => ({ userId: u.userId, serverName: u.serverName });
const Input = z.object({
  spaceId: uuid,
  deviceId: DeviceCert.shape.deviceId,
  kind: z.enum(['personal', 'ledger', 'chat']),
  self: UserRefSchema,
  appliedAt: time,
  fullResync: z.boolean(),
  periodicMs: z.number().positive().default(PERIODIC_MS),
  leaves: z.array(z.object({ ...record, userId: z.string(), serverName: z.string() })),
  roleChanges: z.array(
    z.object({
      ...record,
      ...{
        authorDeviceId: DeviceCert.shape.deviceId,
        userId: z.string(),
        serverName: z.string(),
        role: Role,
      },
      verdict: z.object({ state: z.string(), reason: z.string().optional() }),
    }),
  ),
  skippedTip: z.object({ ...record, parent: KeyringHead.nullable() }).optional(),
  now: time,
});

const ID = '(?<uuid>[^:@]+)';
const OF_USER = '(?<user>[^:]+@.+):';
// Per trigger: its action, and the evidence part of the id.
const RULES = {
  leave: ['remove', ID],
  umk_rotation: ['rotate', `${OF_USER}[0-9a-f]{64}`],
  compromised: ['rotate', `${OF_USER}${ID}`],
  retired: ['rotate', `${OF_USER}${ID}`],
  periodic: ['rotate', ID],
  w4: ['rotate', `${ID}:[0-9]+`],
  role: ['role', `${ID}:(admin|member)`],
} as const;

export type Trigger = keyof typeof RULES;

export interface ObligationView {
  spaceId: string;
  deviceId: string; // this device
  kind: 'personal' | 'ledger' | 'chat';
  self: UserRef;
  ownDevices: ReadonlySet<string>;
  history: ReadonlyMap<number, AppliedEpoch>; // the applied chain
  appliedAt: number; // local time the newest epoch was first applied
  fullResync: boolean;
  periodicMs?: number;
  leaves: readonly (UserRef & { recordId: string; epoch: number })[]; // verified, by their author
  // Verified `role` records with the verdict replay gave them.
  roleChanges: readonly (UserRef & {
    recordId: string;
    epoch: number;
    authorDeviceId: string;
    role: 'admin' | 'member';
    verdict: Verdict;
  })[];
  skippedTip?: { recordId: string; epoch: number; parent: z.infer<typeof KeyringHead> | null };
}

// Per user, as `mergeDirectory` returns it.
export type UserEvidence = UserRef & {
  trustedRotations: readonly SignedRotation[];
  revocations: RevocationIndex;
};

export interface ObligationItem {
  id: string;
  spaceId: string;
  trigger: Trigger;
  action: 'rotate' | 'remove' | 'role';
  subjectUser?: UserRef;
  role?: 'admin' | 'member';
  actor: 'self' | 'ask_admin';
  observedEpoch: number;
}

type Candidate = Omit<ObligationItem, 'actor'> & { batchId: string | null; dismissed: boolean };

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
// The id alone carries the role and the tip's epoch, so a stored obligation is complete.
const lastPart = (id: string) => id.slice(id.lastIndexOf(':') + 1);

// The store does not allow spaces, so `memberKey` cannot be part of an id.
const idUser = (u: UserRef) => `${u.userId}@${u.serverName}`;

// The store is shared with other writers: only this module's own shape is ever executed.
function ownObligation(o: Obligation): boolean {
  if (o.chatSpaceId !== undefined || !Object.hasOwn(RULES, o.trigger)) return false;
  const [action, event] = RULES[o.trigger as Trigger];
  const match = new RegExp(`^${o.spaceId}:${o.trigger}:${event}$`).exec(o.id);
  if (!match || o.action !== action) return false;
  const { uuid: recordOrDevice, user } = match.groups ?? {};
  const idSchema =
    o.trigger === 'retired' || o.trigger === 'compromised' ? DeviceCert.shape.deviceId : uuid;
  if (recordOrDevice !== undefined && !idSchema.safeParse(recordOrDevice).success) return false;
  if (o.trigger === 'periodic' || o.trigger === 'w4') return o.subjectUser === undefined;
  if (!o.subjectUser) return false;
  return user === undefined || user === idUser(o.subjectUser);
}

// Returns what to write or ask for, and the stored ids that verified state now satisfies.
export function deriveObligations(
  view: ObligationView,
  evidence: readonly UserEvidence[],
  stored: readonly Obligation[],
  now: number,
): { items: ObligationItem[]; done: string[] } {
  const parsed = Input.safeParse({ ...view, now });
  if (!parsed.success) throw new Error('obligations: invalid_input');
  const input = parsed.data;
  const { spaceId } = input;
  const chain = [...view.history.values()].sort((a, b) => a.state.epoch - b.state.epoch);
  if (chain.some((c) => c.record.spaceId !== spaceId))
    throw new Error('obligations: invalid_input');
  const tip = chain.at(-1);
  const me = memberKey(input.self);
  const own = tip?.state.members.get(me);
  if (!tip || !own) return { items: [], done: [] };
  const members = tip.state.members;
  const selfAdmin = own.role === 'admin';
  const observedEpoch = tip.state.epoch;

  const addedAt = (key: string) => {
    let since = observedEpoch;
    for (const c of [...chain].reverse()) {
      if (!c.state.members.has(key)) break;
      since = c.state.epoch;
    }
    return since;
  };
  const hasRole = (key: string, role: string, above: number) =>
    chain.some((c) => c.state.epoch > above && c.state.members.get(key)?.role === role);

  // The role intent lapses once the target or this user's admin role was ever gone since.
  const lapsed = (key: string, from: number) =>
    chain.some(
      ({ state }) =>
        state.epoch >= from && (!state.members.has(key) || state.members.get(me)?.role !== 'admin'),
    );
  const revocationsOf = (user: UserEvidence) =>
    memberKey(user.revocations.user) === memberKey(user) ? [...user.revocations.devices] : [];

  const found = new Map<string, Candidate>();
  const add = (
    trigger: Trigger,
    action: Candidate['action'],
    event: string,
    extra: Pick<Candidate, 'subjectUser' | 'role'> = {},
  ) => {
    const id = `${spaceId}:${trigger}:${event}`;
    const base = { id, spaceId, trigger, action, observedEpoch, ...extra };
    found.set(id, { ...base, batchId: null, dismissed: false });
  };

  for (const leave of input.leaves) {
    const key = memberKey(leave);
    if (members.has(key) && leave.epoch >= addedAt(key))
      add('leave', 'remove', leave.recordId, { subjectUser: userOf(leave) });
  }
  for (const user of evidence) {
    const key = memberKey(user);
    if (!members.has(key)) continue;
    const extra = { subjectUser: userOf(user) };
    for (const { rotation } of user.trustedRotations)
      if (memberKey(rotation) === key)
        add('umk_rotation', 'rotate', `${idUser(user)}:${hex(rotation.newUmkPub)}`, extra);
    for (const [deviceId, { reason }] of revocationsOf(user))
      add(reason, 'rotate', `${idUser(user)}:${deviceId}`, extra);
  }
  if (input.kind === 'chat' && now - input.appliedAt > input.periodicMs)
    add('periodic', 'rotate', tip.record.recordId);
  const skipped = input.skippedTip;
  if (input.fullResync && skipped) {
    const head = keyringHeadOf(tip.record);
    const { parent } = skipped;
    const child =
      skipped.epoch === observedEpoch + 1 &&
      parent?.recordId === head.recordId &&
      parent.version === head.version &&
      parent.hash === head.hash;
    const rival = skipped.epoch === observedEpoch && skipped.recordId !== tip.record.recordId;
    if (child || rival) add('w4', 'rotate', `${skipped.recordId}:${String(skipped.epoch)}`);
  }
  for (const change of input.roleChanges) {
    const key = memberKey(change);
    const { state, reason } = change.verdict;
    const uncovered = state === 'superseded' && reason === 'not_covered';
    if (!uncovered || !view.ownDevices.has(change.authorDeviceId)) continue;
    if (lapsed(key, change.epoch) || hasRole(key, change.role, change.epoch)) continue;
    const extra = { subjectUser: userOf(change), role: change.role };
    add('role', 'role', `${change.recordId}:${change.role}`, extra);
  }

  const settled = new Set<string>();
  for (const o of stored) {
    if (o.spaceId !== spaceId) continue;
    if (o.done) {
      settled.add(o.id);
      continue;
    }
    if (!ownObligation(o)) continue;
    // A stored W4 is only run while the skipped tip it names still qualifies.
    if (o.trigger === 'w4' && !found.has(o.id) && observedEpoch <= Number(lastPart(o.id))) continue;
    const trigger = o.trigger as Trigger;
    found.set(o.id, {
      ...{ id: o.id, spaceId, trigger, action: RULES[trigger][0] },
      ...{ observedEpoch: o.observedEpoch, batchId: o.batchId, dismissed: o.dismissed },
      ...(o.subjectUser && { subjectUser: o.subjectUser }),
      ...(trigger === 'role' && { role: lastPart(o.id) as 'admin' | 'member' }),
    });
  }

  // Without an own index nothing shows that a device is not revoked. Stored revocations stay
  // known even when every index passed now is stale.
  const ownIndexes = evidence.filter(
    (u) => memberKey(u) === me && memberKey(u.revocations.user) === me,
  );
  const revokedOwn = new Set(ownIndexes.flatMap(revocationsOf).map(([deviceId]) => deviceId));
  for (const o of stored)
    if ((o.trigger === 'retired' || o.trigger === 'compromised') && ownObligation(o))
      if (o.subjectUser && memberKey(o.subjectUser) === me) revokedOwn.add(lastPart(o.id));
  const satisfied = (o: Candidate) => {
    const key = o.subjectUser ? memberKey(o.subjectUser) : '';
    switch (o.trigger) {
      case 'leave':
        return !members.has(key) || addedAt(key) > o.observedEpoch;
      case 'umk_rotation':
      case 'compromised':
        if (revokedOwn.has(input.deviceId)) return false;
        return chain.some(
          ({ state, record }) =>
            record.recordId === o.batchId &&
            record.authorDeviceId === input.deviceId &&
            state.epoch > o.observedEpoch,
        );
      case 'retired':
        return chain.some(({ state, record: { authorDeviceId: device } }) => {
          const later = state.epoch > o.observedEpoch;
          const trusted = ownIndexes.length > 0 && !revokedOwn.has(device);
          return later && view.ownDevices.has(device) && trusted;
        });
      case 'periodic':
        return observedEpoch > o.observedEpoch;
      case 'w4':
        return observedEpoch > Number(lastPart(o.id));
      case 'role':
        return lapsed(key, o.observedEpoch) || hasRole(key, o.role as string, o.observedEpoch);
    }
  };
  const lastAdmin = (key: string) =>
    members.get(key)?.role === 'admin' &&
    [...members.values()].filter((m) => m.role === 'admin').length === 1;

  const items: ObligationItem[] = [];
  const done: string[] = [];
  for (const candidate of found.values()) {
    if (settled.has(candidate.id)) continue;
    if (satisfied(candidate)) {
      done.push(candidate.id);
      continue;
    }
    const { batchId: _batch, dismissed, ...item } = candidate;
    const key = item.subjectUser ? memberKey(item.subjectUser) : '';
    if (item.trigger === 'leave' && lastAdmin(key)) continue;
    if (!selfAdmin && (item.trigger === 'periodic' || item.trigger === 'w4')) continue;
    // A transition never removes its own author.
    const actor = selfAdmin && !(item.action === 'remove' && key === me) ? 'self' : 'ask_admin';
    if (actor === 'ask_admin' && dismissed) continue;
    items.push({ ...item, actor });
  }
  return { items, done };
}
