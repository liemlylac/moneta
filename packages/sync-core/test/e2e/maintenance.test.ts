import {
  chainLinkOf,
  deviceCertCodec,
  encryptRecord,
  generateSpaceKey,
  generateUserKeys,
  keyringHeadOf,
  memberKey,
  MemoryKeyStore,
  publicKeyFromJwk,
  recordHash,
  signObject,
  stubOf,
  verifyRecord,
} from '@moneta/crypto';
import type { RecordEnvelope, RecordInner, StubEnvelope } from '@moneta/crypto';
import { expect, it } from 'vitest';
import { authenticateEntry } from '../../src/local/authorship.js';
import { MemoryLocalStore } from '../../src/local/memory-store.js';
import { chooseWinner } from '../../src/local/ordering.js';
import { assessHeldSpace } from '../../src/sync/integrity.js';
import { maintainSpace } from '../../src/sync/maintenance.js';

const DAY = 86_400_000;
const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a000${String(n)}`;

it('reclaims a signed deletion below a signed floor without opening a gap', async () => {
  const spaceId = id(0);
  const deviceId = id(1);
  const user = { userId: 'u_alice', serverName: 'a.example' };
  const { umk } = generateUserKeys();
  const keystore = new MemoryKeyStore();
  const dskPub = publicKeyFromJwk(await keystore.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const ctx = {
    cert,
    certSig: signObject(deviceCertCodec, cert, umk.secretKey),
    revocation: { user, devices: new Map() },
    author: { ...user, umkPub: umk.publicKey, trust: 'pinned' as const },
  };
  const key = generateSpaceKey();
  const laterKey = generateSpaceKey();

  let last: RecordEnvelope | undefined;
  async function write(
    recordId: string,
    payload: unknown,
    { version = 1, epoch = 1, sealWith = key } = {},
  ) {
    const link = last && chainLinkOf(last);
    last = await encryptRecord(
      {
        spaceId,
        recordId,
        authorDeviceId: deviceId,
        epoch,
        schemaVersion: 1,
        version,
        devSeq: (link?.devSeq ?? 0) + 1,
        prevHash: link ? recordHash(link, link.nonce, link.ciphertextHash) : new Uint8Array(32),
      },
      { deleted: payload === null, payload, seen: {}, keyringHead: null },
      sealWith,
      keystore,
    );
    return last;
  }
  const created = await write(id(2), { kind: 'transaction' });
  const deletion = await write(id(2), null, { version: 2 });
  const kept = await write(id(3), { kind: 'transaction' });
  const checkpoint = await write(id(4), { kind: 'checkpoint', floors: { [deviceId]: 3 } });
  const locked = await write(id(5), { kind: 'transaction' }, { epoch: 2, sealWith: laterKey });

  // The server: it serves a stub for the replaced copy and lies about what was deleted.
  const peer: (RecordEnvelope | StubEnvelope)[] = [
    stubOf(created),
    deletion,
    kept,
    checkpoint,
    locked,
  ];
  const hints = new Map([[kept.recordId, 1]]);

  const store = new MemoryLocalStore();
  const opened = new Map<string, RecordInner>();
  const start = 1000 * DAY;
  const open = (record: RecordEnvelope, keys: Uint8Array[]) => {
    const result = verifyRecord(record, { ...ctx, canWrite: () => true, keys });
    if (result.status !== 'verified') throw new Error(result.status);
    opened.set(record.recordId, result.inner);
  };
  for (const [index, entry] of peer.entries()) {
    const auth = await authenticateEntry(entry, {
      held: async () => ctx,
      fetch: async () => undefined,
    });
    expect(auth.status).toBe('authenticated');
    const seq = index + 1;
    const readable = 'ciphertext' in entry && entry.epoch === 1;
    if (readable) open(entry, [key]);
    await store.transact(spaceId, (draft) => {
      draft.cursor = seq;
      draft.syncedAt = start;
      if (!('ciphertext' in entry)) {
        draft.evidence.push({ kind: 'stub', stub: entry, seq, receivedAt: start });
        return;
      }
      draft.winners.set(entry.recordId, {
        record: entry,
        seq,
        state: readable ? 'verified' : 'pending_key',
        dirty: false,
        updatedAt: null,
        deletedAt: hints.get(entry.recordId) ?? null,
        receivedAt: start,
      });
      const { version, authorDeviceId } = entry;
      draft.versions.set(entry.recordId, { version, authorDeviceId });
      draft.appliedHeads.set(3, { recordId: id(9), version: 1, hash: 'head' });
    });
  }

  const membership = { authors: new Map([[deviceId, user]]), members: new Set([memberKey(user)]) };
  async function assess(withCheckpoint = true) {
    const data = await store.read(spaceId);
    const held = [
      ...[...data.winners.values()].map(({ record }) => {
        const entry = { link: chainLinkOf(record), stub: false };
        const inner = opened.get(record.recordId);
        return inner ? { ...entry, inner } : entry;
      }),
      ...data.evidence.flatMap((e) => (e.kind === 'stub' ? [{ link: e.stub, stub: true }] : [])),
    ];
    const checkpoints = withCheckpoint ? [chainLinkOf(checkpoint)] : [];
    const assessment = assessHeldSpace(
      { spaceId, held, conflicts: [] },
      checkpoints,
      membership,
      new Set(),
      true,
    );
    return { assessment, revision: data.revision };
  }
  const tombstones = [
    {
      hash: keyringHeadOf(chainLinkOf(deletion)).hash,
      verifiedAt: start,
      inner: opened.get(deletion.recordId),
    },
  ];
  async function maintain(now: number, withCheckpoint = true) {
    const snapshot = await assess(withCheckpoint);
    const common = { spaceId, now, tombstones, pinnedRecordIds: new Set<string>() };
    return maintainSpace(store, { ...common, ...snapshot });
  }
  const later = start + 91 * DAY;
  const nothing = { reclaimedRecordIds: [], reclaimedStubCount: 0 };

  // Away for 91 days, or a clock set 91 days ahead: resync first, delete nothing.
  expect(await maintain(later)).toMatchObject({ fullResyncNeeded: true, ...nothing });
  await store.transact(spaceId, (draft) => {
    draft.syncedAt = later;
  });
  expect(await maintain(later, false)).toMatchObject({ fullResyncNeeded: false, ...nothing });

  expect(await maintain(later)).toMatchObject({
    reclaimedRecordIds: [deletion.recordId],
    reclaimedStubCount: 1,
    w6Warning: { code: 'W6', count: 1, recordIds: [locked.recordId] },
  });
  const after = await store.read(spaceId);
  expect([...after.winners.keys()]).toEqual([kept, checkpoint, locked].map((r) => r.recordId));
  expect(after.evidence).toEqual([]);
  expect((await assess()).assessment).toMatchObject({
    complete: true,
    missing: [],
    inflated: [],
    warnings: [],
  });

  // A replay of either purged copy cannot take the record back.
  const guard = after.versions.get(deletion.recordId);
  const held = guard && { spaceId, recordId: deletion.recordId, ...guard };
  expect(chooseWinner(created, held)).toBe('older');
  expect(chooseWinner(deletion, held)).toBe('equal');

  open(locked, [laterKey]);
  await store.transact(spaceId, (draft) => {
    const winner = draft.winners.get(locked.recordId);
    if (winner) winner.state = 'verified';
  });
  expect((await maintain(later)).w6Warning).toBeUndefined();
});
