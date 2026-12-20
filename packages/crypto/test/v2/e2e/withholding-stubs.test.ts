import { describe, expect, it } from 'vitest';
import { randomBytes } from '@noble/hashes/utils.js';
import { publicKeyFromJwk } from '../../../src/v2/device-keystore.js';
import { deviceCertCodec, generateUserKeys, signObject } from '../../../src/v2/identity.js';
import { assessSpace, type HeldEntry } from '../../../src/v2/integrity.js';
import * as rec from '../../../src/v2/records.js';
import { MemoryKeyStore } from '../../../src/v2/testing/memory-keystore.js';

const [SPACE, R, K, X] = [0, 1, 2, 3].map((n) => `01890a5d-ac96-774b-bcce-b3020000000${String(n)}`);
const DEVICE = '01890a5d-ac96-774b-bcce-b302000000a1';
const user = { userId: 'u_alice', serverName: 'example.com' };
const umk = generateUserKeys().umk;
const store = new MemoryKeyStore();
const dskPub = publicKeyFromJwk(await store.generateSigningKey());
const cert = {
  ...user,
  deviceId: DEVICE,
  dskPub,
  securityLevel: 'software' as const,
  createdAt: 1,
};
const author = { ...user, umkPub: umk.publicKey, trust: 'verified' as const };
const authorCtx = { cert, certSig: signObject(deviceCertCodec, cert, umk.secretKey), author };
const ek = randomBytes(32);

// Alice's device: one hash chain across every record she writes in the space.
const written: rec.RecordEnvelope[] = [];
async function write(
  recordId: string,
  version: number,
  keyringHead: rec.KeyringHead | null = null,
) {
  const l = written.length > 0 ? rec.chainLinkOf(written.at(-1)!) : undefined;
  const prevHash = l ? rec.recordHash(l, l.nonce, l.ciphertextHash) : rec.GENESIS_PREV_HASH;
  const header = { spaceId: SPACE!, recordId, epoch: 1, schemaVersion: 1, authorDeviceId: DEVICE };
  const inner = { payload: { version }, deleted: false, seen: {}, keyringHead };
  const devSeq = written.length + 1;
  const full = { ...header, version, devSeq, prevHash };
  const record = await rec.encryptRecord(full, inner, ek, store);
  written.push(record);
  return record;
}

// Bob's client: verify what the server hands out, then account for it.
const asStub = (record: rec.RecordEnvelope): HeldEntry => ({
  link: rec.verifyStub(rec.stubOf(record), authorCtx),
  stub: true,
});
const asRow = (record: rec.RecordEnvelope): HeldEntry => {
  const reading = rec.verifyRecord(record, { ...authorCtx, canWrite: () => true, keys: [ek] });
  if (reading.status !== 'verified') throw new Error(`not opened: ${reading.status}`);
  return { link: rec.chainLinkOf(record), stub: false, inner: reading.inner };
};

describe('e2e: a server that serves the newest version only as a stub', () => {
  it('names the author device until the author writes a next version', async () => {
    const held = [asStub(await write(R!, 1)), asStub(await write(R!, 2))];
    const stubbed = assessSpace(held);
    expect(stubbed.complete).toBe(false);
    expect(stubbed.stubsOnTop).toEqual([
      { recordId: R, version: 2, authorDeviceId: DEVICE, devSeq: 2 },
    ]);
    held.push(asRow(await write(R!, 3)));
    expect(assessSpace(held)).toMatchObject({ complete: true, stubsOnTop: [], equivocating: [] });
  });

  it('holds a keyringHead only with the exact record it names', async () => {
    const keyring = await write(K!, 1);
    const head = rec.keyringHeadOf(rec.chainLinkOf(keyring));
    const referrer = asRow(await write(X!, 1, head));
    const base = written.slice(0, 3).map(asRow);
    expect(assessSpace([...base, asRow(keyring), referrer]).complete).toBe(true);
    const inner = { payload: 'other', deleted: false, seen: {}, keyringHead: null };
    const other = await rec.encryptRecord(keyring, inner, ek, store);
    const swapped = assessSpace([...base, asRow(other), referrer]);
    expect(swapped).toMatchObject({ complete: false, missingKeyringHeads: [head] });
  });
});
