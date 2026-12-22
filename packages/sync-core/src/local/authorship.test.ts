import {
  buildRevocationIndex,
  deviceCertCodec,
  deviceRevocationCodec,
  encryptRecord,
  generateSpaceKey,
  generateUserKeys,
  MemoryKeyStore,
  publicKeyFromJwk,
  RevocationError,
  signObject,
  stubOf,
  verifyRecord,
} from '@moneta/crypto';
import type { DeviceCert, RecordHeader } from '@moneta/crypto';
import { describe, expect, it, vi } from 'vitest';
import { authenticateEntry, type AuthorContext, type AuthorLookup } from './authorship.js';

const user = { userId: 'u_abc234', serverName: 'example.com' };
const SPACE = '01890a5d-ac96-774b-bcce-b302099a0001';
const DEVICE = '01890a5d-ac96-774b-bcce-b302099a00d1';
const umk = generateUserKeys().umk;
const store = new MemoryKeyStore();
const cert: DeviceCert = {
  ...user,
  deviceId: DEVICE,
  dskPub: publicKeyFromJwk(await store.generateSigningKey()),
  securityLevel: 'software',
  createdAt: 1_765_800_000_000,
};
const certSig = signObject(deviceCertCodec, cert, umk.secretKey);
const key = generateSpaceKey();

const header: RecordHeader = {
  spaceId: SPACE,
  recordId: '01890a5d-ac96-774b-bcce-b302099a0002',
  epoch: 0,
  schemaVersion: 1,
  authorDeviceId: DEVICE,
  version: 1,
  devSeq: 7,
  prevHash: new Uint8Array(32).fill(7),
};
const inner = { payload: null, deleted: true, seen: {}, keyringHead: null };
const row = await encryptRecord(header, inner, key, store);
const stub = stubOf(row);

const noRevocation = buildRevocationIndex(user, [umk.publicKey], []).index;

function revokedAt(devSeq: number) {
  const revocation = {
    ...user,
    deviceId: DEVICE,
    reason: 'retired' as const,
    revokedAt: 1,
    cutoffs: [{ spaceId: SPACE, devSeq }],
  };
  const signature = signObject(deviceRevocationCodec, revocation, umk.secretKey);
  return buildRevocationIndex(user, [umk.publicKey], [{ revocation, signature }]).index;
}

const context = (over: Partial<AuthorContext> = {}): AuthorContext => ({
  cert,
  certSig,
  author: { ...user, umkPub: umk.publicKey, trust: 'pinned' },
  revocation: noRevocation,
  ...over,
});

const lookup = (held?: AuthorContext, fetched?: AuthorContext) => ({
  held: vi.fn<AuthorLookup['held']>().mockResolvedValue(held),
  fetch: vi.fn<AuthorLookup['fetch']>().mockResolvedValue(fetched),
});

const flip = (bytes: Uint8Array) => bytes.map((b, i) => (i === 0 ? b ^ 1 : b));

const reason = async (entry: Parameters<typeof authenticateEntry>[0], ctx = context()) => {
  const result = await authenticateEntry(entry, lookup(ctx));
  return result.status === 'rejected' ? result.reason : result.status;
};

describe('authenticateEntry', () => {
  it('keeps the row and its context for the full check', async () => {
    const ctx = context();
    const result = await authenticateEntry(row, lookup(ctx));
    if (result.status !== 'authenticated') throw new Error('rejected');
    expect(result.entry).toBe(row);
    expect(result.ctx).toBe(ctx);
    const full = verifyRecord(row, { ...result.ctx, canWrite: () => true, keys: [key] });
    expect(full.status).toBe('verified');
  });

  it('gives a row and its stub the same link', async () => {
    const [a, b] = [
      await authenticateEntry(row, lookup(context())),
      await authenticateEntry(stub, lookup(context())),
    ];
    if (a.status !== 'authenticated' || b.status !== 'authenticated') throw new Error('rejected');
    expect(a.link).toEqual(b.link);
    expect(a.link.ciphertextHash).toEqual(stub.ciphertextHash);
    expect(a.link).not.toHaveProperty('signature');
    expect(b.entry).toBe(stub);
  });

  it('does not fetch a held certificate', async () => {
    const port = lookup(context());
    await authenticateEntry(row, port);
    expect(port.held).toHaveBeenCalledWith(DEVICE);
    expect(port.fetch).not.toHaveBeenCalled();
  });

  it('fetches a missing certificate once', async () => {
    const port = lookup(undefined, context());
    expect((await authenticateEntry(row, port)).status).toBe('authenticated');
    expect(port.fetch).toHaveBeenCalledExactlyOnceWith(DEVICE);
  });

  it('classifies a device still unknown after one fetch per attempt', async () => {
    const port = lookup();
    const expected = { status: 'rejected', reason: 'unknown_device' };
    expect(await authenticateEntry(row, port)).toEqual(expected);
    expect(port.fetch).toHaveBeenCalledTimes(1);
    expect(await authenticateEntry(stub, port)).toEqual(expected);
    expect(port.fetch).toHaveBeenCalledTimes(2);
  });

  it('propagates a directory error from either lookup', async () => {
    const failure = new Error('directory offline');
    const fetching = lookup();
    fetching.fetch.mockRejectedValue(failure);
    await expect(authenticateEntry(row, fetching)).rejects.toBe(failure);
    const holding = lookup();
    holding.held.mockRejectedValue(failure);
    await expect(authenticateEntry(row, holding)).rejects.toBe(failure);
    expect(holding.fetch).not.toHaveBeenCalled();
  });

  it('accepts the cutoff and rejects the next devSeq', async () => {
    expect(await reason(row, context({ revocation: revokedAt(7) }))).toBe('authenticated');
    expect(await reason(row, context({ revocation: revokedAt(6) }))).toBe('revoked_device');
    expect(await reason(stub, context({ revocation: revokedAt(6) }))).toBe('revoked_device');
  });

  it('rejects a certificate that does not chain to the held UMK', async () => {
    const author = { ...user, umkPub: generateUserKeys().umk.publicKey, trust: 'pinned' as const };
    expect(await reason(row, context({ author }))).toBe('bad_device_cert');
  });

  it('rejects an author whose UMK is not trusted', async () => {
    const author = { ...user, umkPub: umk.publicKey, trust: 'untrusted' as const };
    expect(await reason(row, context({ author }))).toBe('untrusted_author');
  });

  it('rejects any changed signed byte', async () => {
    const changed = [
      { ...row, nonce: flip(row.nonce) },
      { ...row, ciphertext: flip(row.ciphertext) },
      { ...row, signature: flip(row.signature) },
      { ...row, format: 2 },
      { ...stub, ciphertextHash: flip(stub.ciphertextHash) },
    ];
    for (const entry of changed) expect(await reason(entry)).toBe('bad_signature');
  });

  it('rejects a malformed id without asking the directory', async () => {
    for (const entry of [
      { ...row, authorDeviceId: '../x' },
      { ...stub, devSeq: 0 },
    ]) {
      const port = lookup();
      const expected = { status: 'rejected', reason: 'malformed' };
      expect(await authenticateEntry(entry, port)).toEqual(expected);
      expect(port.held).not.toHaveBeenCalled();
      expect(port.fetch).not.toHaveBeenCalled();
    }
  });

  it('rejects bytes of the wrong length', async () => {
    expect(await reason({ ...row, nonce: new Uint8Array(23) })).toBe('malformed');
    expect(await reason({ ...row, format: 0 })).toBe('malformed');
  });

  it('propagates a revocation index held for another user', async () => {
    const other = { userId: 'u_zzz234', serverName: 'example.com' };
    const revocation = buildRevocationIndex(other, [umk.publicKey], []).index;
    const attempt = authenticateEntry(row, lookup(context({ revocation })));
    await expect(attempt).rejects.toBeInstanceOf(RevocationError);
  });
});

describe('AuthorContext', () => {
  it('requires a revocation index', () => {
    // @ts-expect-error revocation is required
    const incomplete: AuthorContext = { cert, certSig, author: context().author };
    expect(incomplete.revocation).toBeUndefined();
  });
});
