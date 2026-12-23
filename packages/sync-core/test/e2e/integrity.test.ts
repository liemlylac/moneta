import {
  chainLinkOf,
  deviceCertCodec,
  encryptRecord,
  generateSpaceKey,
  generateUserKeys,
  memberKey,
  MemoryKeyStore,
  publicKeyFromJwk,
  recordHash,
  signObject,
  verifyRecord,
} from '@moneta/crypto';
import type { RecordEnvelope } from '@moneta/crypto';
import { expect, it } from 'vitest';
import { authenticateEntry } from '../../src/local/authorship.js';
import { indexLinks } from '../../src/local/chain.js';
import { assessHeldSpace } from '../../src/sync/integrity.js';

it('repulls authenticated history and keeps equivocation evidence separate from held rows', async () => {
  const id = (n: number) => `01890a5d-ac96-774b-bcce-b302099a000${String(n)}`;
  const spaceId = id(0);
  const deviceId = id(1);
  const user = { userId: 'u_alice', serverName: 'a.example' };
  const { umk } = generateUserKeys();
  const store = new MemoryKeyStore();
  const dskPub = publicKeyFromJwk(await store.generateSigningKey());
  const cert = { ...user, deviceId, dskPub, securityLevel: 'software' as const, createdAt: 1 };
  const ctx = {
    cert,
    certSig: signObject(deviceCertCodec, cert, umk.secretKey),
    revocation: { user, devices: new Map() },
    author: { ...user, umkPub: umk.publicKey, trust: 'pinned' as const },
  };
  const key = generateSpaceKey();
  const write = (recordId: string, prev?: RecordEnvelope) => {
    const link = prev && chainLinkOf(prev);
    return encryptRecord(
      {
        spaceId,
        recordId,
        authorDeviceId: deviceId,
        epoch: 1,
        schemaVersion: 1,
        version: 1,
        devSeq: (link?.devSeq ?? 0) + 1,
        prevHash: link ? recordHash(link, link.nonce, link.ciphertextHash) : new Uint8Array(32),
      },
      { deleted: true, payload: null, seen: {}, keyringHead: null },
      key,
      store,
    );
  };
  const first = await write(id(2));
  const middle = await write(id(3), first);
  const last = await write(id(4), middle);
  const fork = await write(id(5));
  let served = [first, last, fork];
  const peer = () => served;
  const membership = { authors: new Map([[deviceId, user]]), members: new Set([memberKey(user)]) };

  async function pull(fullResync: boolean) {
    const accepted = [];
    for (const record of peer()) {
      const auth = await authenticateEntry(record, {
        held: async () => ctx,
        fetch: async () => undefined,
      });
      if (auth.status !== 'authenticated') continue;
      const opened = verifyRecord(record, { ...auth.ctx, canWrite: () => true, keys: [key] });
      if (opened.status === 'verified')
        accepted.push({ link: auth.link, stub: false, inner: opened.inner });
    }
    const { links, conflicts } = indexLinks(
      spaceId,
      accepted.map((entry) => entry.link),
    );
    const held = accepted.filter(
      ({ link }) => links.get(link.authorDeviceId)?.get(link.devSeq) === link,
    );
    return assessHeldSpace({ spaceId, held, conflicts }, [], membership, new Set(), fullResync);
  }

  const w9 = { code: 'W9', deviceIds: [deviceId], recordIds: [first.recordId, fork.recordId] };
  expect(await pull(false)).toMatchObject({
    missing: [{ deviceId, from: 2, to: 2 }],
    warnings: [w9],
  });
  expect(await pull(true)).toMatchObject({ warnings: [{ code: 'W5', deviceIds: [deviceId] }, w9] });
  served = [...served, middle];
  expect(await pull(true)).toMatchObject({ missing: [], incomplete: false, warnings: [w9] });
});
