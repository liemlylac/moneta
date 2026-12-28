import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { publicKeyFromJwk } from '../src/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../src/identity.js';
import { uekBindingCodec, type UserRef } from '../src/identity.js';
import * as K from '../src/keyring.js';
import * as W from '../src/keyring-writer.js';
import { replayKeyring, recordHashOf, type Held, type HeldRow } from '../src/keyring-replay.js';
import type { ReplayResult } from '../src/keyring-replay.js';
import * as R from '../src/records.js';
import { MemoryKeyStore } from '../src/testing/memory-keystore.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000c01';
const START: W.Counters = { devSeq: 0, prevHash: R.GENESIS_PREV_HASH };
async function person(name: string, n: number, keys = generateUserKeys()) {
  const user: UserRef = { userId: `u_${name}`, serverName: 'a.example' };
  const { uek, umk } = keys;
  const store = new MemoryKeyStore();
  const deviceId = `01890a5d-ac96-774b-bcce-b3020000000${String(n)}`;
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = signObject(uekBindingCodec, binding, umk.secretKey);
  const trust = 'pinned' as const;
  const recipient = { ...binding, uekBindingSig, umkPub: umk.publicKey, trust };
  const author = { ...user, umkPub: umk.publicKey, trust };
  const ctx = { cert, certSig: signObject(deviceCertCodec, cert, umk.secretKey), author };
  return { user, uek, keys, ctx, recipient, w: { store, deviceId, user } };
}
type P = Awaited<ReturnType<typeof person>>;
type B = { records: R.RecordEnvelope[] };
const people = await Promise.all('alice bob carol'.split(' ').map((n, i) => person(n, i + 1)));
const [alice, bob, carol] = people as [P, P, P];
const recipients = people.map((p) => p.recipient);

let clock = 0;
const rows = (b: B, p: P, from?: number): HeldRow[] => {
  if (from !== undefined) clock = from - 1;
  return b.records.map((record) => ({ seq: ++clock, record, ctx: p.ctx }));
};
const stub = ({ seq, record, ctx }: HeldRow): Held => {
  const { userId, serverName } = ctx.author;
  return { seq, stub: R.chainLinkOf(record), author: { userId, serverName } };
};
const view = (b: W.BuiltTransition, counters = b.counters): W.KeyringView => {
  const parent = R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope);
  return { spaceId: SPACE, seen: {}, recipients, counters, state: b.state, parent, ek: b.ek };
};
type Over = { header?: Partial<R.RecordHeader>; deleted?: boolean };
type Spec = [
  epoch: number,
  key: Uint8Array,
  head: R.KeyringHead | null,
  payload?: unknown,
  o?: Over,
];
const write = async (p: P, c: W.Counters, ...[epoch, key, head, payload = { n: 1 }, o]: Spec) => {
  const h = { spaceId: SPACE, recordId: uuidv7(), epoch, schemaVersion: 1, version: 1 };
  const own = { authorDeviceId: p.w.deviceId, devSeq: c.devSeq + 1, prevHash: c.prevHash };
  const header = { ...h, ...own, ...o?.header };
  const inner = { payload, deleted: o?.deleted ?? false, seen: {}, keyringHead: head };
  const record = await R.encryptRecord(header, inner, key, p.w.store);
  const link = R.chainLinkOf(record);
  const prevHash = R.recordHash(link, link.nonce, link.ciphertextHash);
  return { records: [record], counters: { devSeq: link.devSeq, prevHash } };
};
const headOf = (b: B) => R.keyringHeadOf(R.chainLinkOf(b.records.at(-1) as R.RecordEnvelope));
const add = (p: P, role: K.Role, history: W.Add['history']) => ({ ...p.user, role, history });

const space = { spaceId: SPACE, counters: START, seen: {} };
const g = await W.buildGenesis(alice.w, space, alice.recipient);
const bobCarol = { adds: [add(bob, 'admin', 'all'), add(carol, 'member', 'from-join')] };
const t1 = await W.buildTransition(alice.w, view(g), bobCarol);
const v1 = view(t1);
const base = () => [...rows(g, alice, 1), ...rows(t1, alice)];
function replay(entries: Held[]): ReplayResult {
  const p = alice;
  const knownKeys = new Map([[0, { ek: g.ek, hk: g.hk }]]);
  const own = { ownDevices: new Set([p.w.deviceId]), uekSecret: p.uek.secretKey, knownKeys };
  const io = { isRevokedAbove: () => false, fullResync: false, ...own };
  return replayKeyring({ spaceId: SPACE, entries, self: p.user, ...io });
}
const idOf = (b: B, i = -1) => (b.records.at(i) as R.RecordEnvelope).recordId;

const verdict = (res: ReplayResult, b: B) =>
  res.verdicts.get(recordHashOf(R.chainLinkOf(b.records[0] as R.RecordEnvelope)));

async function epochCopy(recordId: string) {
  return write(
    carol,
    START,
    2,
    K.kPub(SPACE),
    headOf(t1),
    {
      kind: 'epoch',
      epoch: 2,
      sealed: [],
    },
    { header: { recordId } },
  );
}

describe('version-1 selection for withdrawals', () => {
  it.each([false, true])(
    'applies an own-stub withdrawal with a colliding epoch row (stranger first: %s)',
    async (strangerFirst) => {
      const transition = await W.buildTransition(alice.w, v1, { removes: [carol.user] });
      const target = transition.records[0] as R.RecordEnvelope;
      const withdrawal = await W.buildWithdrawal(alice.w, view(t1, transition.counters), target);
      const stranger = await epochCopy(target.recordId);
      const entries = base();
      const early = strangerFirst ? rows(stranger, carol) : [];
      const [remove, epoch] = rows(transition, alice) as [HeldRow, HeldRow];
      const late = strangerFirst ? [] : rows(stranger, carol);
      const res = replay([
        ...entries,
        ...early,
        stub(remove),
        epoch,
        ...late,
        ...rows(withdrawal, alice),
      ]);
      expect(verdict(res, withdrawal)).toEqual({ state: 'applied', reason: 'withdrawal' });
      expect(res.chain.at(-1)?.state).toEqual(t1.state);
    },
  );

  it.each([false, true])('applies an ordinary later version (deleted: %s)', async (deleted) => {
    const plain = await write(alice, t1.counters, 1, t1.ek, headOf(t1));
    const stranger = await epochCopy(idOf(plain));
    for (const editor of [alice, bob]) {
      const edit = await write(
        editor,
        editor === alice ? plain.counters : START,
        1,
        t1.ek,
        headOf(t1),
        deleted ? null : { n: 2 },
        {
          header: { recordId: idOf(plain), version: 2 },
          deleted,
        },
      );
      const res = replay([
        ...base(),
        ...rows(plain, alice),
        ...rows(stranger, carol),
        ...rows(edit, editor),
      ]);
      expect(verdict(res, edit)).toEqual({ state: 'applied' });
      if (editor === bob) {
        const [original] = rows(plain, alice) as [HeldRow];
        const unreadable = replay([
          ...base(),
          stub(original),
          ...rows(stranger, carol),
          ...rows(edit, bob),
        ]);
        expect(verdict(unreadable, edit)).toEqual({ state: 'invalid', reason: 'W10' });
      }
    }
  });

  it('keeps an own keyring row and refuses a withdrawal from another device', async () => {
    const transition = await W.buildTransition(alice.w, v1, { removes: [carol.user] });
    const target = transition.records[0] as R.RecordEnvelope;
    const plain = await write(
      bob,
      START,
      1,
      t1.ek,
      headOf(t1),
      { n: 1 },
      { header: { recordId: target.recordId } },
    );
    const wd = await W.buildWithdrawal(alice.w, view(t1, transition.counters), target);
    const wrongDevice = await write(bob, START, 1, t1.ek, headOf(t1), null, {
      header: { recordId: target.recordId, version: 2 },
      deleted: true,
    });
    const entries = [...base(), ...rows(transition, alice)];
    const refused = replay([...entries, ...rows(wrongDevice, bob)]);
    expect(verdict(refused, wrongDevice)).toEqual({ state: 'invalid', reason: 'W10' });
    const stranger = await epochCopy(target.recordId);
    const res = replay([
      ...entries,
      ...rows(plain, bob),
      ...rows(stranger, carol),
      ...rows(wd, alice),
    ]);
    expect(verdict(res, wd)).toEqual({ state: 'skipped', reason: 'W22' });
    expect(res.chain.at(-1)?.state).toEqual(transition.state);
  });
});
