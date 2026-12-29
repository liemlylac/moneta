import { describe, expect, it } from 'vitest';
import { publicKeyFromJwk } from '../src/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject, uekBindingCodec } from '../src/identity.js';
import * as W from '../src/keyring-writer.js';
import { replayKeyring, type HeldRow } from '../src/keyring-replay.js';
import { chainLinkOf, GENESIS_PREV_HASH, type RecordEnvelope } from '../src/records.js';
import { MemoryKeyStore } from '../src/testing/memory-keystore.js';
import { rewriteTarget } from '../src/write-rules.js';

const spaceId = '01890a5d-ac96-774b-bcce-b30200000f02';
async function person(userId: string, deviceId: string) {
  const user = { userId, serverName: 'a.example' };
  const { umk, uek } = generateUserKeys();
  const store = new MemoryKeyStore();
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const author = { ...user, umkPub: umk.publicKey, trust: 'pinned' as const };
  const binding = { ...user, uekPub: uek.publicKey };
  const recipient = {
    ...author,
    ...binding,
    uekBindingSig: signObject(uekBindingCodec, binding, umk.secretKey),
  };
  const ctx = { author, cert, certSig: signObject(deviceCertCodec, cert, umk.secretKey) };
  return { user, recipient, ctx, uek, writer: { user, deviceId, store } };
}

const alice = await person('u_alice', '01890a5d-ac96-774b-bcce-b30200000f03');
const bob = await person('u_bob', '01890a5d-ac96-774b-bcce-b30200000f04');
const genesis = await W.buildGenesis(
  alice.writer,
  { spaceId, seen: {}, counters: { devSeq: 0, prevHash: GENESIS_PREV_HASH } },
  alice.recipient,
);
const view = (t: W.BuiltTransition): W.KeyringView => ({
  spaceId,
  seen: {},
  counters: t.counters,
  recipients: [alice.recipient, bob.recipient],
  state: t.state,
  parent: chainLinkOf(t.records.at(-1) as RecordEnvelope),
  ek: t.ek,
});
const joined = await W.buildTransition(alice.writer, view(genesis), {
  adds: [{ ...bob.user, role: 'member', history: 'from-join' }],
});
const rotated = await W.buildTransition(alice.writer, view(joined), {});
const latest = await W.buildTransition(alice.writer, view(rotated), {});
const entries: HeldRow[] = [genesis, joined, rotated, latest]
  .flatMap((t) => t.records)
  .map((record, i) => ({ record, seq: i + 1, ctx: alice.ctx }));
const { chain } = replayKeyring({
  spaceId,
  entries,
  self: alice.user,
  uekSecret: alice.uek.secretKey,
  ownDevices: new Set([alice.writer.deviceId]),
  isRevokedAbove: () => false,
  fullResync: false,
});
const tip = chain.at(-1)!;
const noHk = [...chain.slice(0, -1), { ...tip, bundle: { ek: latest.ek } }];
const record = { epoch: 2, keyring: false, kind: 'transaction' };

describe('rewrite key class', () => {
  it.each([0, undefined, 1])('keeps origin %s hidden after the join at epoch 1', (originEpoch) => {
    expect(rewriteTarget({ ...record, originEpoch }, chain)).toEqual({
      kind: 'rewrite',
      epoch: 3,
      keyClass: 'hk',
    });
    expect(rewriteTarget({ ...record, originEpoch }, noHk)).toEqual({ kind: 'wait', code: 'W18' });
  });

  it('uses HK for a superseded copy created at the join epoch itself', () => {
    expect(rewriteTarget({ ...record, epoch: 1, originEpoch: 1 }, chain)).toEqual({
      kind: 'rewrite',
      epoch: 3,
      keyClass: 'hk',
    });
  });

  it('uses EK for a later origin, even without HK', () => {
    expect(rewriteTarget({ ...record, originEpoch: 2 }, noHk)).toEqual({
      kind: 'rewrite',
      epoch: 3,
      keyClass: 'ek',
    });
  });

  it('uses EK for unknown origins when there is no from-join member', () => {
    expect(
      rewriteTarget({ ...record, epoch: 0, originEpoch: undefined }, chain.slice(0, 1)),
    ).toEqual({
      kind: 'rewrite',
      epoch: 0,
      keyClass: 'ek',
    });
  });

  it.each(['opening_snapshot', 'linked_chat', 'checkpoint'])('keeps %s under EK', (kind) => {
    for (const originEpoch of [0, undefined, 1]) {
      expect(rewriteTarget({ ...record, kind, originEpoch }, noHk)).toEqual({
        kind: 'rewrite',
        epoch: 3,
        keyClass: 'ek',
      });
    }
  });
});
