import { keyringHeadOf, memberKey } from '@moneta/crypto';
import type { AppliedEpoch, SignedRotation, UserRef } from '@moneta/crypto';
import { describe, expect, it } from 'vitest';
import { MemoryTrustStore, type Obligation } from '../src/local/trust-store.js';
import { deriveObligations } from '../src/sync/obligations.js';
import type { ObligationItem, ObligationView, UserEvidence } from '../src/sync/obligations.js';

const uuid = (n: number) => `01890a5d-ac96-774b-bcce-b302099a${String(n).padStart(4, '0')}`;
const user = (name: string): UserRef => ({ userId: `u_${name}`, serverName: 'a.example' });
const [me, bob, eve] = [user('me'), user('bob'), user('eve')];
const SPACE = uuid(900);
const deviceId = (n: number) => uuid(n).replace('-774b-', '-874b-');
const [PHONE, LAPTOP, FOREIGN] = [deviceId(1), deviceId(2), deviceId(3)];
const DAY = 86_400_000;
type Role = 'admin' | 'member';
type Who = [UserRef, Role][];
const both: Who = [
  [me, 'admin'],
  [bob, 'member'],
];
const asMember: Who = [
  [me, 'member'],
  [bob, 'admin'],
];

const applied = (epoch: number, who: Who = both, device = FOREIGN): AppliedEpoch => ({
  record: {
    ...{ spaceId: SPACE, recordId: uuid(100 + epoch), authorDeviceId: device, epoch },
    ...{ schemaVersion: 1, format: 1, version: 1, devSeq: epoch + 1 },
    ...{ prevHash: new Uint8Array(32), nonce: new Uint8Array(24) },
    ...{ ciphertextHash: new Uint8Array(32) },
  },
  payload: { kind: 'epoch', epoch, sealed: [] },
  state: {
    epoch,
    members: new Map(who.map(([u, role]) => [memberKey(u), { ...u, role }])),
  },
});
const view = (chain = [applied(0)], over: Partial<ObligationView> = {}): ObligationView => ({
  ...{ spaceId: SPACE, deviceId: PHONE, kind: 'ledger', self: me },
  ownDevices: new Set([PHONE, LAPTOP]),
  history: new Map(chain.map((c) => [c.state.epoch, c])),
  ...{ appliedAt: 0, fullResync: false, leaves: [], roleChanges: [] },
  ...over,
});
type Devices = [string, 'retired' | 'compromised'][];
const evidence = (who: UserRef, keys: number[] = [], devices: Devices = []): UserEvidence => ({
  ...who,
  trustedRotations: keys.map(
    (k) => ({ rotation: { ...who, newUmkPub: new Uint8Array(32).fill(k) } }) as SignedRotation,
  ),
  revocations: {
    user: who,
    devices: new Map(devices.map(([d, reason]) => [d, { reason, cutoffs: new Map() }])),
  },
});
// What the writer stores for an item.
const keep = (item: ObligationItem, over: Partial<Obligation> = {}): Obligation => ({
  ...{ id: item.id, spaceId: item.spaceId, trigger: item.trigger, action: item.action },
  ...{ observedEpoch: item.observedEpoch, attempts: 0 },
  ...{ batchId: null, done: false, dismissed: false },
  ...(item.subjectUser && { subjectUser: item.subjectUser }),
  ...over,
});
const derive = (v: ObligationView, ev: UserEvidence[] = [], stored: Obligation[] = [], now = 0) =>
  deriveObligations(v, ev, stored, now);
const one = (v: ObligationView, ev: UserEvidence[] = [], now = 0) => {
  const { items } = derive(v, ev, [], now);
  expect(items).toHaveLength(1);
  return items[0] as ObligationItem;
};
const leave = (epoch: number, n = 500, who = bob) => ({ ...who, recordId: uuid(n), epoch });
const at = (who: UserRef) => `${who.userId}@${who.serverName}`;

describe('leave', () => {
  const v = view([applied(0)], { leaves: [leave(0)] });

  it('asks an admin to remove the leaver, once', () => {
    const item = one(v);
    expect(item).toEqual({
      id: `${SPACE}:leave:${uuid(500)}`,
      ...{ spaceId: SPACE, trigger: 'leave', action: 'remove', subjectUser: bob },
      ...{ actor: 'self', observedEpoch: 0 },
    });
    expect(derive(v, [], [keep(item)])).toEqual({ items: [item], done: [] });
  });

  it('gives a non-admin ask_admin, done once the leaver is gone', () => {
    const three: Who = [...asMember, [eve, 'member']];
    const item = one(view([applied(0, three)], { leaves: [leave(0, 500, eve)] }));
    expect(item.actor).toBe('ask_admin');
    const gone = view([applied(0, three), applied(1, asMember)]);
    expect(derive(gone, [], [keep(item)])).toEqual({ items: [], done: [item.id] });
  });

  it('ignores a leave from before the latest add, and a new leave is a new id', () => {
    const chain = [applied(0), applied(1, [[me, 'admin']]), applied(2), applied(3)];
    expect(derive(view(chain, { leaves: [leave(1)] })).items).toEqual([]);
    const again = one(view(chain, { leaves: [leave(1), leave(2, 501)] }));
    expect(again.id).toBe(`${SPACE}:leave:${uuid(501)}`);
  });

  it('is done when the leaver was removed and added again', () => {
    const item = one(v);
    const chain = [applied(0), applied(1, [[me, 'admin']]), applied(2)];
    const later = view(chain, { leaves: [leave(0)] });
    expect(derive(later, [], [keep(item)])).toEqual({ items: [], done: [item.id] });
    expect(derive(later, [], [keep(item, { done: true })])).toEqual({ items: [], done: [] });
  });

  it('waits for another admin before acting on the last admin', () => {
    const alone = view([applied(0, asMember)], { leaves: [leave(0)] });
    expect(derive(alone).items).toEqual([]);
    const two: Who = [
      [me, 'admin'],
      [bob, 'admin'],
    ];
    expect(one(view([applied(0, two)], { leaves: [leave(0)] })).actor).toBe('self');
  });

  it('never lets the leaver write their own removal', () => {
    const two: Who = [
      [me, 'admin'],
      [bob, 'admin'],
    ];
    expect(one(view([applied(0, two)], { leaves: [leave(0, 500, me)] })).actor).toBe('ask_admin');
  });
});

describe.each([
  ['umk_rotation', (who: UserRef) => evidence(who, [7]), `${at(bob)}:${'07'.repeat(32)}`],
  [
    'compromised',
    (who: UserRef) => evidence(who, [], [[FOREIGN, 'compromised']]),
    `${at(bob)}:${FOREIGN}`,
  ],
] as const)('%s', (trigger, of, event) => {
  const item = () => one(view(), [of(bob)]);

  it('rotates where admin and asks elsewhere, only for members', () => {
    expect(item()).toEqual({
      id: `${SPACE}:${trigger}:${event}`,
      ...{ spaceId: SPACE, trigger, action: 'rotate', subjectUser: bob },
      ...{ actor: 'self', observedEpoch: 0 },
    });
    expect(one(view([applied(0, asMember)]), [of(bob)]).actor).toBe('ask_admin');
    expect(one(view(), [of(me)]).subjectUser).toEqual(me);
    expect(derive(view(), [of(eve)]).items).toEqual([]);
    expect(derive(view([applied(0, [[bob, 'admin']])]), [of(bob)]).items).toEqual([]);
  });

  it('is done only by the batch stored on it', () => {
    const first = item();
    const v = view([applied(0), applied(1, both, PHONE)]);
    // Another admin's, or this device's earlier, transition does not count.
    for (const batchId of [null, uuid(999)])
      expect(derive(v, [of(bob)], [keep(first, { batchId })]).items).toHaveLength(1);
    const sent = keep(first, { batchId: uuid(101) });
    expect(derive(v, [of(bob)], [sent])).toEqual({ items: [], done: [first.id] });
    // Another author's record under that id, or one not above the first sight, does not count.
    const foreign = view([applied(0), applied(1, both, LAPTOP)]);
    expect(derive(foreign, [of(bob)], [sent]).done).toEqual([]);
    expect(derive(v, [of(bob)], [{ ...sent, observedEpoch: 1 }]).done).toEqual([]);
    expect(derive(v, [of(bob)], [{ ...sent, done: true }])).toEqual({ items: [], done: [] });
  });

  it('hides a dismissed request until this user is promoted', () => {
    const asked = one(view([applied(0, asMember)]), [of(bob)]);
    const dismissed = keep(asked, { dismissed: true });
    expect(derive(view([applied(0, asMember)]), [of(bob)], [dismissed]).items).toEqual([]);
    expect(derive(view(), [of(bob)], [dismissed]).items[0]?.actor).toBe('self');
  });

  it('keeps a stored item whose evidence is not passed, and leaves other spaces alone', () => {
    const first = item();
    expect(derive(view(), [], [keep(first)]).items).toEqual([first]);
    expect(derive(view(), [], [keep(first, { spaceId: uuid(901) })]).items).toEqual([]);
  });
});

it('derives a new obligation for a second rotation or revoked device', () => {
  const first = derive(view(), [evidence(bob, [7], [[FOREIGN, 'compromised']])]).items;
  const stored = first.map((i) => keep(i, { done: true }));
  const more = evidence(
    bob,
    [7, 8],
    [
      [FOREIGN, 'compromised'],
      [uuid(4), 'compromised'],
    ],
  );
  expect(derive(view(), [more], stored).items.map((i) => i.id)).toEqual([
    `${SPACE}:umk_rotation:${at(bob)}:${'08'.repeat(32)}`,
    `${SPACE}:compromised:${at(bob)}:${uuid(4)}`,
  ]);
});

it('skips a rotation listed under another user', () => {
  const wrong = { ...evidence(bob), trustedRotations: evidence(me, [7]).trustedRotations };
  expect(derive(view(), [wrong]).items).toEqual([]);
});

describe('retired', () => {
  const ev = [evidence(bob, [], [[FOREIGN, 'retired']])];
  const first = () => one(view(), ev);
  const after = (device: string, extra: UserEvidence[] = [evidence(me)]) =>
    derive(view([applied(0), applied(1, both, device)]), [...ev, ...extra], [keep(first())]);

  it('rotates where admin and asks elsewhere', () => {
    expect(first()).toMatchObject({ trigger: 'retired', actor: 'self', observedEpoch: 0 });
    expect(one(view([applied(0, asMember)]), ev).actor).toBe('ask_admin');
  });

  it('is done by a later transition of a non-revoked own device only', () => {
    expect(after(LAPTOP).done).toEqual([first().id]);
    expect(after(FOREIGN).items).toHaveLength(1);
    expect(after(LAPTOP, [evidence(me, [], [[LAPTOP, 'retired']])]).done).toEqual([]);
    const snapshots = [evidence(me), evidence(me, [], [[LAPTOP, 'retired']])];
    expect(after(LAPTOP, snapshots).done).toEqual([]);
    expect(after(LAPTOP, snapshots.reverse()).done).toEqual([]);
    // Another user's revocation of the same device id changes nothing.
    const theirs = evidence(eve, [], [[LAPTOP, 'retired']]);
    expect(after(LAPTOP, [evidence(me), theirs]).done).toEqual([first().id]);
    // Without the own index the author may be revoked.
    expect(after(LAPTOP, []).done).toEqual([]);
    const borrowed = { ...evidence(me), revocations: evidence(eve).revocations };
    expect(after(LAPTOP, [borrowed]).done).toEqual([]);
    const own = view([applied(0, both, PHONE)]);
    expect(derive(own, ev, [keep(first())]).done).toEqual([]);
  });

  it('combines every own index, in either order', () => {
    const indexes = [evidence(me), evidence(me, [], [[LAPTOP, 'retired']])];
    for (const extra of [indexes, [...indexes].reverse()])
      expect(after(LAPTOP, extra).done).toEqual([]);
  });

  it.each(['retired', 'compromised'] as const)(
    'remembers a stored %s own device when the index is stale',
    (reason) => {
      const revoked = one(view(), [evidence(me, [], [[LAPTOP, reason]])]);
      const v = view([applied(0), applied(1, both, LAPTOP)]);
      const known = (over: Partial<Obligation>) =>
        derive(v, [...ev, evidence(me)], [keep(first()), keep(revoked, over)]).done;
      // Done, or stored for another space: the device stays revoked.
      expect(known({})).not.toContain(first().id);
      expect(known({ done: true })).toEqual([]);
      const elsewhere = revoked.id.replace(SPACE, uuid(901));
      expect(known({ spaceId: uuid(901), id: elsewhere })).toEqual([]);
      // Another user's device with the same id changes nothing.
      const theirs = revoked.id.replace(at(me), at(eve));
      expect(known({ id: theirs, subjectUser: eve })).toContain(first().id);
    },
  );

  it.each(['retired', 'compromised'] as const)(
    'lets a %s device close no rotation with its own batch',
    (reason) => {
      const asked = one(view(), [evidence(bob, [7])]);
      const sent = keep(asked, { batchId: uuid(101) });
      const v = view([applied(0), applied(1, both, PHONE)]);
      expect(derive(v, [evidence(me)], [sent]).done).toEqual([asked.id]);
      const revoked = [evidence(me), evidence(me, [], [[PHONE, reason]])];
      expect(derive(v, revoked, [sent]).done).toEqual([]);
      const stored = keep(one(view(), [revoked[1] as UserEvidence]), { done: true });
      expect(derive(v, [evidence(me)], [sent, stored]).done).toEqual([]);
    },
  );
});

describe('periodic', () => {
  const chat = view([applied(0)], { kind: 'chat', appliedAt: 1000 });

  it('rotates a chat only past the interval', () => {
    expect(derive(chat, [], [], 1000 + 7 * DAY).items).toEqual([]);
    const item = one(chat, [], 1001 + 7 * DAY);
    expect(item).toMatchObject({ id: `${SPACE}:periodic:${uuid(100)}`, actor: 'self' });
    expect(derive({ ...chat, periodicMs: 5 }, [], [], 1005).items).toEqual([]);
    expect(derive({ ...chat, periodicMs: 5 }, [], [], 1006).items).toHaveLength(1);
    expect(derive({ ...chat, kind: 'ledger' }, [], [], 9 * DAY).items).toEqual([]);
    const member = view([applied(0, asMember)], { kind: 'chat' });
    expect(derive(member, [], [], 9 * DAY).items).toEqual([]);
  });

  it('is done by any later epoch, and the next interval derives again', () => {
    const item = one(chat, [], 8 * DAY);
    const next = view([applied(0), applied(1)], { kind: 'chat' });
    expect(derive(next, [], [keep(item)], DAY)).toEqual({ items: [], done: [item.id] });
    const later = derive(next, [], [keep(item, { done: true })], 8 * DAY);
    expect(later.items.map((i) => i.id)).toEqual([`${SPACE}:periodic:${uuid(101)}`]);
  });
});

describe('w4', () => {
  const tip = applied(0);
  const head = keyringHeadOf(tip.record);
  const skipped = (epoch: number, parent = head, recordId = uuid(600)) => ({
    fullResync: true,
    skippedTip: { recordId, epoch, parent },
  });
  const run = (over: Partial<ObligationView>) => derive(view([tip], over)).items;

  it('needs the whole parent head, not only its hash', () => {
    expect(run(skipped(1, { ...head, recordId: uuid(601) }))).toEqual([]);
    expect(run(skipped(1, { ...head, version: 2 }))).toEqual([]);
  });

  it('rotates over a competitor or a child of the applied record', () => {
    expect(run(skipped(0))[0]?.id).toBe(`${SPACE}:w4:${uuid(600)}:0`);
    expect(run(skipped(1))[0]).toMatchObject({ trigger: 'w4', actor: 'self' });
  });

  it('gives nothing otherwise', () => {
    const other = { ...head, hash: keyringHeadOf(applied(1).record).hash };
    expect(run(skipped(1, other))).toEqual([]);
    expect(run(skipped(2))).toEqual([]);
    expect(run(skipped(0, head, uuid(100)))).toEqual([]);
    expect(run({ ...skipped(1), fullResync: false })).toEqual([]);
    const member = view([applied(0, asMember)], skipped(0));
    expect(derive(member).items).toEqual([]);
  });

  it('runs a stored one only while its tip still qualifies', () => {
    const [item] = run(skipped(1)) as [ObligationItem];
    const stored = [keep(item)];
    expect(derive(view([tip], skipped(1)), [], stored).items).toEqual([item]);
    for (const over of [skipped(2, head, uuid(601)), {}])
      expect(derive(view([tip], over), [], stored)).toEqual({ items: [], done: [] });
  });

  it('is done only above the tip epoch', () => {
    const [item] = run(skipped(1)) as [ObligationItem];
    const upTo = (n: number) =>
      view([applied(0), applied(1), applied(2)].slice(0, n + 1), skipped(1));
    expect(derive(upTo(1), [], [keep(item)]).done).toEqual([]);
    expect(derive(upTo(2), [], [keep(item)])).toEqual({ items: [], done: [item.id] });
  });
});

describe('role', () => {
  const change = (over: object = {}) => ({
    ...{ ...bob, recordId: uuid(700), epoch: 0, authorDeviceId: PHONE, role: 'admin' as const },
    verdict: { state: 'superseded' as const, reason: 'not_covered' },
    ...over,
  });
  const chain = [applied(0), applied(1)];
  const v = view(chain, { roleChanges: [change()] });
  const none = (over: object, c = chain) => {
    expect(derive(view(c, { roleChanges: [change(over)] })).items).toEqual([]);
  };

  it('writes an uncovered own change again', () => {
    expect(one(v)).toEqual({
      id: `${SPACE}:role:${uuid(700)}:admin`,
      ...{ spaceId: SPACE, trigger: 'role', action: 'role', subjectUser: bob, role: 'admin' },
      ...{ actor: 'self', observedEpoch: 1 },
    });
  });

  it('gives nothing for skipped, foreign, met or targetless changes', () => {
    none({ verdict: { state: 'skipped' } });
    none({ verdict: { state: 'superseded', reason: 'lower_seq_rival' } });
    none({ authorDeviceId: FOREIGN });
    none({ userId: eve.userId });
    none({ role: 'member' });
    none({}, [applied(0, asMember), applied(1, asMember)]);
    const promoted: Who = [
      [me, 'admin'],
      [bob, 'admin'],
    ];
    none({}, [applied(0), applied(1, promoted), applied(2)]);
  });

  it.each([
    ['the target was removed and added again', [[me, 'admin']] as Who],
    ['this user lost and regained the admin role', asMember],
  ])('lapses when %s', (_name, between) => {
    const gap = view([applied(0), applied(1, between), applied(2)], { roleChanges: [change()] });
    expect(derive(gap).items).toEqual([]);
    const item = one(v);
    const stored = keep({ ...item, observedEpoch: 0 });
    expect(derive(gap, [], [stored])).toEqual({ items: [], done: [item.id] });
  });

  it('lapses when the target joins only after the role record', () => {
    none({}, [applied(0, [[me, 'admin']]), applied(1)]);
  });

  it('is done when the role is given, or the target or admin role is gone', () => {
    const item = one(v);
    const done = (who: Who) =>
      derive(view([...chain, applied(2, who)]), [], [keep(item)]).done.length;
    expect(done(both)).toBe(0);
    expect(derive(v, [], [keep(item)]).items).toEqual([item]);
    expect(
      done([
        [me, 'admin'],
        [bob, 'admin'],
      ]),
    ).toBe(1);
    expect(done([[me, 'admin']])).toBe(1);
    expect(done(asMember)).toBe(1);
  });
});

it('gives nothing without an applied epoch', () => {
  expect(derive(view([]))).toEqual({ items: [], done: [] });
});

it.each([
  ['spaceId', { spaceId: 'x' }],
  ['deviceId', { deviceId: 'x' }],
  ['kind', { kind: 'other' }],
  ['appliedAt', { appliedAt: -1 }],
  ['periodicMs', { periodicMs: 0 }],
  ['leave', { leaves: [{ ...leave(0), recordId: 'a:b' }] }],
  ['skippedTip', { skippedTip: { recordId: uuid(1), epoch: -1, parent: null } }],
])('refuses an invalid %s', (_name, over) => {
  expect(() => derive(view([applied(0)], over as object))).toThrow('obligations: invalid_input');
});

describe('stored obligations', () => {
  const all = () => {
    const change = {
      ...{ ...bob, recordId: uuid(700), epoch: 0, authorDeviceId: PHONE },
      ...{
        role: 'admin' as const,
        verdict: { state: 'superseded' as const, reason: 'not_covered' },
      },
    };
    const head = keyringHeadOf(applied(1).record);
    const v = view([applied(0), applied(1)], {
      ...{ kind: 'chat', fullResync: true, leaves: [leave(0)], roleChanges: [change] },
      skippedTip: { recordId: uuid(600), epoch: 2, parent: head },
    });
    const ev = evidence(
      bob,
      [7],
      [
        [FOREIGN, 'compromised'],
        [uuid(4), 'retired'],
      ],
    );
    return { v, items: derive(v, [ev], [], 8 * DAY).items };
  };

  it('round trip through the trust store, one per trigger', async () => {
    const { v, items } = all();
    expect(items.map((i) => i.trigger).sort()).toEqual(
      ['compromised', 'leave', 'periodic', 'retired', 'role', 'umk_rotation', 'w4'].sort(),
    );
    const store = new MemoryTrustStore();
    for (const item of items) await expect(store.addObligation(keep(item))).resolves.toBe(true);
    const again = derive(v, [], await store.obligations()).items;
    expect(again.map((i) => i.id).sort()).toEqual(items.map((i) => i.id).sort());
  });

  it('never executes what another writer stored', () => {
    const { items } = all();
    const bare = view([applied(0), applied(1)]);
    const spoiled = items.flatMap((i) => [
      keep(i, { action: 'add' }),
      keep(i, { trigger: 'mirror' }),
      keep(i, { chatSpaceId: uuid(901) }),
      keep(i, { id: `${i.id}x` }),
      keep(i, { id: uuid(700) }),
      keep(i, { subjectUser: i.subjectUser ? undefined : bob }),
    ]);
    for (const o of spoiled) expect(derive(bare, [], [o])).toEqual({ items: [], done: [] });
    const [rotation] = items.filter((i) => i.trigger === 'umk_rotation');
    const other = keep(rotation as ObligationItem, { subjectUser: eve });
    expect(derive(bare, [], [other]).items).toEqual([]);
  });
});

it.each(['-'.repeat(36), uuid(1).toUpperCase(), uuid(1).replaceAll('-', '0')])(
  'never executes a stored obligation with evidence %s',
  (bad) => {
    const stored = (trigger: string, action: string, event: string) =>
      keep({
        ...{ id: `${SPACE}:${trigger}:${event}`, spaceId: SPACE, trigger: trigger as 'leave' },
        ...{ action: action as 'remove', subjectUser: bob, actor: 'self', observedEpoch: 0 },
      });
    for (const o of [
      stored('leave', 'remove', bad),
      stored('retired', 'rotate', `${at(bob)}:${bad}`),
      stored('role', 'role', `${bad}:admin`),
    ])
      expect(derive(view(), [], [o]).items).toEqual([]);
  },
);

it('derives a rotation for each own retired device', () => {
  const first = one(view(), [evidence(me, [], [[LAPTOP, 'retired']])]);
  expect(first).toMatchObject({ trigger: 'retired', subjectUser: me, actor: 'self' });
  const both2 = evidence(
    me,
    [],
    [
      [LAPTOP, 'retired'],
      [uuid(4), 'retired'],
    ],
  );
  const next = derive(view(), [both2], [keep(first, { done: true })]).items;
  expect(next.map((i) => i.id)).toEqual([`${SPACE}:retired:${at(me)}:${uuid(4)}`]);
});

it('ignores a revocation index of another user', () => {
  const borrowed = evidence(eve, [], [[FOREIGN, 'compromised']]).revocations;
  expect(derive(view(), [{ ...evidence(bob), revocations: borrowed }]).items).toEqual([]);
});

it('never reports done for an id that was not stored', () => {
  // An uncovered promotion whose author has been demoted since.
  const change = {
    ...{ ...bob, recordId: uuid(700), epoch: 0, authorDeviceId: PHONE, role: 'admin' as const },
    verdict: { state: 'superseded' as const, reason: 'not_covered' },
  };
  const two: Who = [...asMember.slice(0, 1), [bob, 'member'], [eve, 'admin']];
  const v = view([applied(0), applied(1, two)], { roleChanges: [change] });
  expect(derive(v)).toEqual({ items: [], done: [] });
});

it('refuses history of another space', () => {
  const other = applied(0);
  const record = { ...other.record, spaceId: uuid(901) };
  expect(() => derive(view([{ ...other, record }]))).toThrow('obligations: invalid_input');
});

it('admits UUIDv8 device evidence and refuses other UUID versions for devices', () => {
  const retired = one(view(), [evidence(bob, [], [[FOREIGN, 'retired']])]);
  const wrongVersion = keep(retired, {
    id: retired.id.replace(FOREIGN, FOREIGN.replace('-874b-', '-474b-')),
  });
  expect(derive(view(), [], [wrongVersion, keep(retired)]).items).toEqual([retired]);
});
