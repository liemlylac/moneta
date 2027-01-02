import { beforeEach, describe, expect, it } from 'vitest';
import * as v2 from '@moneta/crypto';
import { v7 as uuidv7 } from 'uuid';
import {
  acceptShare,
  addTransaction,
  compareSas,
  createClient,
  createWallet,
  DemoError,
  DemoServer,
  editTransaction,
  injectUnknownDeviceRecord,
  readWallet,
  shareWallet,
  toHex,
  type DemoClient,
} from '../src/flow.js';

let server: DemoServer;
let alice: DemoClient;
let bob: DemoClient;
let spaceId: string;
let salary: string;
let coffee: string;
let rent: string;

beforeEach(async () => {
  server = new DemoServer();
  alice = await createClient('u_alice', server);
  bob = await createClient('u_bob', server);
  spaceId = createWallet(alice);
  salary = await addTransaction(alice, server, spaceId, 20_000_000, 'VND', 'salary');
  coffee = await addTransaction(alice, server, spaceId, -45_000, 'VND', 'coffee');
  rent = await addTransaction(alice, server, spaceId, -5_000_000, 'VND', 'rent');
  shareWallet(alice, server, spaceId, bob.userId);
  acceptShare(bob, server, spaceId);
});

const BALANCE = BigInt(20_000_000 - 45_000 - 5_000_000);
const amounts = (c: DemoClient) =>
  readWallet(c, server, spaceId)
    .transactions.map((t) => t.tx.amount)
    .sort((a, b) => a - b);

describe('share', () => {
  it('Bob reads the same balance and transactions as Alice', () => {
    const view = readWallet(bob, server, spaceId);
    expect(view.rejections).toEqual([]);
    expect(view.balances).toEqual({ VND: BALANCE });
    expect(readWallet(alice, server, spaceId).balances).toEqual({ VND: BALANCE });
    expect(view.transactions.map((t) => t.authorUserId)).toEqual(['u_alice', 'u_alice', 'u_alice']);
  });

  it('records carry client UUIDv7 ids, the full header and no plaintext on the server', () => {
    const view = server.serverView(spaceId);
    expect(view.map((r) => r.recordId)).toEqual([salary, coffee, rent]);
    for (const row of view) {
      expect(row.recordId[14]).toBe('7');
      expect(row).toMatchObject({ epoch: 1, schemaVersion: 1, version: 1, tampered: false });
      expect(row.ciphertextBytes % 256).toBe(16);
      expect(Object.keys(row)).not.toContain('amount');
    }
    expect(view.map((r) => r.devSeq)).toEqual([1, 2, 3]);
  });

  it('Bob writes too and Alice verifies his record', async () => {
    await addTransaction(bob, server, spaceId, -100_000, 'VND', 'groceries');
    expect(readWallet(alice, server, spaceId).balances).toEqual({ VND: BALANCE - 100_000n });
  });

  it('an edit raises the version and both read the new amount', async () => {
    readWallet(bob, server, spaceId);
    await editTransaction(alice, server, spaceId, coffee, -50_000, 'VND', 'coffee x2');
    const edited = readWallet(bob, server, spaceId).transactions.find((t) => t.recordId === coffee);
    expect(edited).toMatchObject({ version: 2, tx: { amount: -50_000, note: 'coffee x2' } });
  });
});

describe('several currencies', () => {
  it('Bob reads one balance per currency, never converted', async () => {
    await addTransaction(alice, server, spaceId, 1234, 'USD', 'refund');
    await addTransaction(alice, server, spaceId, -29, 'USD', 'fee');
    const expected = { VND: BALANCE, USD: 1205n };
    expect(readWallet(alice, server, spaceId).balances).toEqual(expected);
    const view = readWallet(bob, server, spaceId);
    expect(view.rejections).toEqual([]);
    expect(view.balances).toEqual(expected);
  });

  it('an edit can move a record to another currency', async () => {
    readWallet(bob, server, spaceId);
    await editTransaction(alice, server, spaceId, coffee, -250, 'EUR', 'coffee abroad');
    expect(readWallet(bob, server, spaceId).balances).toEqual({ VND: 15_000_000n, EUR: -250n });
  });

  it('a sum beyond the safe integer range stays exact', async () => {
    const max = Number.MAX_SAFE_INTEGER;
    for (const amount of [max, max, 1])
      await addTransaction(alice, server, spaceId, amount, 'JPY', 'big');
    expect(readWallet(bob, server, spaceId).balances.JPY).toBe(2n * BigInt(max) + 1n);
  });
});

describe('attacks on the server are rejected and honest records still read', () => {
  it('flipped ciphertext byte', () => {
    server.flipCiphertextByte(coffee);
    const view = readWallet(bob, server, spaceId);
    expect(view.rejections).toMatchObject([{ recordId: coffee, code: 'bad_signature' }]);
    expect(amounts(bob)).toEqual([-5_000_000, 20_000_000]);
    expect(view.balances).toEqual({ VND: 15_000_000n });
  });

  it('swapped ciphertexts between two records', () => {
    server.swapCiphertexts(salary, rent);
    const view = readWallet(bob, server, spaceId);
    expect(view.rejections.map((r) => [r.recordId, r.code])).toEqual([
      [salary, 'bad_signature'],
      [rent, 'bad_signature'],
    ]);
    expect(view.transactions.map((t) => t.recordId)).toEqual([coffee]);
  });

  it('older version served after Bob saw the newer one', async () => {
    await editTransaction(alice, server, spaceId, rent, -6_000_000, 'VND', 'rent raised');
    readWallet(bob, server, spaceId);
    server.serveOlderVersion(rent);
    const view = readWallet(bob, server, spaceId);
    expect(view.rejections).toMatchObject([{ recordId: rent, code: 'rollback' }]);
    expect(view.transactions.find((t) => t.recordId === rent)?.tx.amount).toBe(-6_000_000);
  });

  it('record injected from an unknown device claiming to be Alice', async () => {
    await injectUnknownDeviceRecord(server, spaceId, alice.userId);
    const view = readWallet(bob, server, spaceId);
    expect(view.rejections).toMatchObject([{ code: 'bad_device_cert' }]);
    expect(view.balances).toEqual({ VND: BALANCE });
    expect(view.transactions.some((t) => t.tx.note === 'injected')).toBe(false);
  });

  it('a previously verified record keeps its verified value when tampered later', () => {
    readWallet(bob, server, spaceId);
    server.flipCiphertextByte(salary);
    const view = readWallet(bob, server, spaceId);
    expect(view.rejections).toHaveLength(1);
    expect(view.balances).toEqual({ VND: BALANCE });
  });

  it('restore brings back the honest server', async () => {
    await editTransaction(alice, server, spaceId, rent, -6_000_000, 'VND', 'rent raised');
    server.serveOlderVersion(rent);
    expect(server.servesOlderVersion()).toBe(true);
    server.flipCiphertextByte(coffee);
    await injectUnknownDeviceRecord(server, spaceId, alice.userId);
    server.restore();
    expect(server.servesOlderVersion()).toBe(false);
    expect(readWallet(bob, server, spaceId).rejections).toEqual([]);
  });

  it('a record from a device with no certificate is rejected', () => {
    const [row] = server.rows(spaceId);
    server.push({ ...row!.envelope, authorDeviceId: '01890a5d-ac96-774b-bcce-b30200000000' });
    expect(readWallet(bob, server, spaceId).rejections).toMatchObject([{ code: 'unknown_device' }]);
  });

  it('a writer the reader does not know as a member is rejected', async () => {
    const carol = await createClient('u_carol', server);
    shareWallet(bob, server, spaceId, carol.userId);
    acceptShare(carol, server, spaceId);
    await addTransaction(carol, server, spaceId, -1, 'VND', 'carol');
    expect(readWallet(alice, server, spaceId).rejections).toMatchObject([
      { code: 'no_write_rights' },
    ]);
    expect(readWallet(bob, server, spaceId).rejections).toEqual([]);
  });
});

describe('identity failures reject the row, not the wallet', () => {
  it('a record from a device certified for a user the directory does not know', async () => {
    await injectUnknownDeviceRecord(server, spaceId, 'u_ghost');
    const view = readWallet(bob, server, spaceId);
    expect(view.rejections).toMatchObject([{ code: 'untrusted_author' }]);
    expect(view.balances).toEqual({ VND: BALANCE });
  });

  it('records of an author whose directory UMK differs from the pin', async () => {
    readWallet(bob, server, spaceId);
    await addTransaction(bob, server, spaceId, -100_000, 'VND', 'groceries');
    const entry = server.directory(alice.userId)!;
    server.publishIdentity({ ...entry, umkPub: v2.generateUserKeys().umk.publicKey });
    const view = readWallet(bob, server, spaceId);
    expect(view.rejections.map((r) => r.code)).toEqual(Array(3).fill('identity_changed'));
    expect(view.balances).toEqual({ VND: BALANCE - 100_000n });
  });
});

describe('a member device writing an invalid payload', () => {
  async function pushRaw(writer: DemoClient, inner: v2.RecordInner): Promise<string> {
    const recordId = uuidv7();
    const header: v2.RecordHeader = {
      spaceId,
      recordId,
      epoch: 1,
      schemaVersion: 1,
      authorDeviceId: writer.cert.deviceId,
      version: 1,
      devSeq: 1,
      prevHash: v2.GENESIS_PREV_HASH,
    };
    const key = writer.wallets.get(spaceId)!.key;
    server.push(await v2.encryptRecord(header, inner, key, writer.store));
    return recordId;
  }
  const base = { seen: {}, keyringHead: null };

  it('a float amount is rejected as bad_payload', async () => {
    const id = await pushRaw(bob, {
      ...base,
      payload: { amount: 1.5, currency: 'VND', note: 'x' },
      deleted: false,
    });
    const view = readWallet(alice, server, spaceId);
    expect(view.rejections).toMatchObject([{ recordId: id, code: 'bad_payload' }]);
    expect(view.balances).toEqual({ VND: BALANCE });
  });

  it('an unsupported currency is rejected as bad_payload and the rest still reads', async () => {
    const id = await pushRaw(bob, {
      ...base,
      payload: { amount: -1, currency: 'GBP', note: 'x' },
      deleted: false,
    });
    const view = readWallet(alice, server, spaceId);
    expect(view.rejections).toMatchObject([{ recordId: id, code: 'bad_payload' }]);
    expect(view.transactions).toHaveLength(3);
    expect(view.balances).toEqual({ VND: BALANCE });
  });

  it('a deleted record is rejected as bad_payload', async () => {
    const id = await pushRaw(bob, {
      ...base,
      payload: null,
      deleted: true,
    });
    const view = readWallet(alice, server, spaceId);
    expect(view.rejections).toMatchObject([{ recordId: id, code: 'bad_payload' }]);
    expect(view.balances).toEqual({ VND: BALANCE });
  });
});

describe('a record written by a newer app version', () => {
  it('is shown as unreadable, not as a rejection', async () => {
    const header: v2.RecordHeader = {
      spaceId,
      recordId: uuidv7(),
      epoch: 1,
      schemaVersion: 1,
      authorDeviceId: bob.cert.deviceId,
      version: 1,
      devSeq: 1,
      prevHash: v2.GENESIS_PREV_HASH,
    };
    const nonce = new Uint8Array(24).fill(1);
    const ciphertext = new Uint8Array(272).fill(2);
    const signed = v2.recordSigningInput(2, v2.recordAad(header), nonce, ciphertext);
    const signature = await bob.store.sign(signed);
    server.push({ ...header, format: 2, nonce, ciphertext, signature });
    const view = readWallet(alice, server, spaceId);
    expect(view.unreadable).toEqual([
      { seq: expect.any(Number), recordId: header.recordId, format: 2 },
    ]);
    expect(view.rejections).toEqual([]);
    expect(view.balances).toEqual({ VND: BALANCE });
  });
});

describe('server attack controls', () => {
  it('refuse impossible targets', () => {
    expect(() => {
      server.flipCiphertextByte('missing');
    }).toThrow(DemoError);
    expect(() => {
      server.swapCiphertexts(coffee, coffee);
    }).toThrow(/two different/);
    expect(() => {
      server.serveOlderVersion(coffee);
    }).toThrow(/only one version/);
    expect(() => {
      server.serveOlderVersion('missing');
    }).toThrow(/no record/);
  });
});

describe('SAS', () => {
  it('matches for honest pins and marks both sides verified', () => {
    const sas = compareSas(alice, bob);
    expect(sas.match).toBe(true);
    expect(sas.emojiA).toHaveLength(7);
    expect(sas.emojiA).toEqual(sas.emojiB);
    expect(sas.digitsA).toEqual(sas.digitsB);
    expect(alice.pins.get('u_bob')?.trust).toBe('verified');
    expect(bob.pins.get('u_alice')?.trust).toBe('verified');
  });

  it('mismatches when one side pinned a substituted key', () => {
    const fake = v2.generateUserKeys().umk.publicKey;
    alice.pins.set('u_bob', { umkPub: fake, trust: 'pinned' });
    const sas = compareSas(alice, bob);
    expect(sas.match).toBe(false);
    expect(alice.pins.get('u_bob')?.trust).toBe('pinned');
  });

  it('refuses the same user or an unpinned peer', async () => {
    expect(() => compareSas(alice, alice)).toThrow(/two different/);
    const carol = await createClient('u_carol', server);
    expect(() => compareSas(alice, carol)).toThrow(/not pinned/);
  });
});

describe('failure paths', () => {
  it('toHex encodes bytes', () => {
    expect(toHex(Uint8Array.of(0, 15, 255))).toBe('000fff');
  });

  it('createClient refuses a taken user id', async () => {
    await expect(createClient('u_alice', server)).rejects.toThrow(/already exists/);
  });

  it('addTransaction refuses a float, a long note or an unknown wallet', async () => {
    await expect(addTransaction(alice, server, spaceId, 1.5, 'VND', 'x')).rejects.toThrow(
      DemoError,
    );
    await expect(addTransaction(alice, server, spaceId, 1, 'VND', 'x'.repeat(201))).rejects.toThrow(
      DemoError,
    );
    await expect(addTransaction(alice, server, 'nope', 1, 'VND', 'x')).rejects.toThrow(/no key/);
  });

  it('editTransaction refuses an unknown record', async () => {
    await expect(editTransaction(alice, server, spaceId, 'missing', 1, 'VND', 'x')).rejects.toThrow(
      /read the wallet/,
    );
  });

  it('shareWallet refuses self, unknown users and keys that do not match the pin', async () => {
    expect(() => {
      shareWallet(alice, server, spaceId, alice.userId);
    }).toThrow(/yourself/);
    expect(() => {
      shareWallet(alice, server, spaceId, 'u_nobody');
    }).toThrow(/knows no user/);

    const carol = await createClient('u_carol', server);
    const entry = server.directory(carol.userId)!;
    server.publishIdentity({ ...entry, uekPub: v2.generateUserKeys().uek.publicKey });
    expect(() => {
      shareWallet(alice, server, spaceId, carol.userId);
    }).toThrow(/not signed by the pinned identity/);

    server.publishIdentity({ ...entry, umkPub: v2.generateUserKeys().umk.publicKey });
    expect(() => {
      shareWallet(alice, server, spaceId, carol.userId);
    }).toThrow(/identity key changed/);
  });

  it('acceptShare refuses a missing, duplicate or tampered share', async () => {
    expect(() => {
      acceptShare(bob, server, spaceId);
    }).toThrow(/already open/);
    const carol = await createClient('u_carol', server);
    expect(() => {
      acceptShare(carol, server, spaceId);
    }).toThrow(/no key was shared/);
    shareWallet(alice, server, spaceId, carol.userId);
    const share = server.keyShareFor(spaceId, carol.userId)!;
    share.ciphertext[0] = (share.ciphertext[0] ?? 0) ^ 1;
    expect(() => {
      acceptShare(carol, server, spaceId);
    }).toThrow(/tampered/);
  });

  it('readWallet refuses a wallet the client holds no key for', async () => {
    const carol = await createClient('u_carol', server);
    expect(() => readWallet(carol, server, spaceId)).toThrow(/no key/);
  });
});

it('refuses a member record with a valid signature under a mismatched certificate ID', async () => {
  const cert = { ...alice.cert, deviceId: uuidv7() };
  const certSig = v2.signObject(v2.deviceCertCodec, cert, alice.keys.umk.secretKey);
  server.registerDevice({ cert, certSig });
  const recordId = uuidv7();
  const envelope = await v2.encryptRecord(
    {
      spaceId,
      recordId,
      epoch: 1,
      schemaVersion: 1,
      authorDeviceId: cert.deviceId,
      version: 1,
      devSeq: 1,
      prevHash: v2.GENESIS_PREV_HASH,
    },
    {
      payload: { kind: 'transaction', amount: 1, currency: 'VND', occurredAt: 1, note: 'forged' },
      deleted: false,
      seen: {},
      keyringHead: null,
    },
    alice.wallets.get(spaceId)!.key,
    alice.store,
  );
  server.push(envelope);
  const view = readWallet(bob, server, spaceId);
  expect(view.rejections).toMatchObject([{ recordId, code: 'bad_device_cert' }]);
  expect(view.balances).toEqual({ VND: BALANCE });
});
