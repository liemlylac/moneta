import { beforeEach, describe, expect, it } from 'vitest';
import {
  acceptShare,
  addTransaction,
  createClient,
  createWallet,
  DemoServer,
  deleteTransaction,
  editTransaction,
  injectUnknownDeviceRecord,
  readWallet,
  shareWallet,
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
  // Preserve the device ordering the competing-copy fixtures rely on.
  do {
    server = new DemoServer();
    alice = await createClient('u_alice', server);
    bob = await createClient('u_bob', server);
  } while (alice.cert.deviceId > bob.cert.deviceId);
  spaceId = createWallet(alice);
  salary = await addTransaction(alice, server, spaceId, 1000, 'VND', 'salary');
  coffee = await addTransaction(alice, server, spaceId, -45, 'VND', 'coffee');
  rent = await addTransaction(alice, server, spaceId, -500, 'VND', 'rent');
  shareWallet(alice, server, spaceId, bob.userId);
  acceptShare(bob, server, spaceId);
  readWallet(bob, server, spaceId);
});

const read = (client: DemoClient) => readWallet(client, server, spaceId);
const idsOf = (client: DemoClient) => read(client).transactions.map((t) => t.recordId);

describe('Bob writes', () => {
  it('adds a transaction that Alice verifies as his', async () => {
    const groceries = await addTransaction(bob, server, spaceId, -120, 'VND', 'groceries');
    const view = read(alice);
    expect(view.rejections).toEqual([]);
    expect(view.balances).toEqual({ VND: 335n });
    expect(view.transactions.at(-1)).toMatchObject({ recordId: groceries, authorUserId: 'u_bob' });
  });

  it('edits and deletes a transaction of Alice', async () => {
    await editTransaction(bob, server, spaceId, coffee, -50, 'VND', 'two coffees');
    await deleteTransaction(bob, server, spaceId, rent);
    const view = read(alice);
    expect(view.rejections).toEqual([]);
    expect(view.balances).toEqual({ VND: 950n });
    expect(view.transactions.find((t) => t.recordId === coffee)?.authorUserId).toBe('u_bob');
  });
});

describe('deletion', () => {
  it('removes the transaction for both and keeps a signed record on the server', async () => {
    await deleteTransaction(alice, server, spaceId, rent);
    for (const client of [alice, bob]) {
      expect(idsOf(client)).toEqual([salary, coffee]);
      expect(read(client).balances).toEqual({ VND: 955n });
      expect(read(client).rejections).toEqual([]);
    }
    const stored = server.serverView(spaceId).find((r) => r.recordId === rent);
    expect(stored).toMatchObject({ version: 2, tampered: false });
    expect(JSON.parse(stored!.wire)).toMatchObject({ deletedAt: expect.any(String) });
  });

  it('is read by a member who never saw the transaction', async () => {
    await deleteTransaction(alice, server, spaceId, rent);
    const carol = await createClient('u_carol', server);
    shareWallet(alice, server, spaceId, carol.userId);
    acceptShare(carol, server, spaceId);
    expect(idsOf(carol)).toEqual([salary, coffee]);
    expect(read(carol).rejections).toEqual([]);
  });

  it('refuses an unknown or already deleted record, for delete and for edit', async () => {
    await expect(deleteTransaction(alice, server, spaceId, 'missing')).rejects.toThrow(
      /read the wallet/,
    );
    await deleteTransaction(alice, server, spaceId, rent);
    read(bob);
    await expect(deleteTransaction(bob, server, spaceId, rent)).rejects.toThrow(/already deleted/);
    await expect(editTransaction(bob, server, spaceId, rent, 1, 'VND', 'x')).rejects.toThrow(
      /already deleted/,
    );
  });

  it('cannot be undone or forged by the server', async () => {
    await deleteTransaction(alice, server, spaceId, rent);
    read(bob);
    server.serveOlderVersion(rent);
    expect(read(bob).rejections).toMatchObject([{ recordId: rent, code: 'rollback' }]);
    expect(idsOf(bob)).toEqual([salary, coffee]);
    server.flipCiphertextByte(rent);
    expect(read(bob).rejections).toMatchObject([{ recordId: rent, code: 'bad_signature' }]);
    expect(idsOf(bob)).toEqual([salary, coffee]);
  });
});

describe('deletion against an edit of the same version', () => {
  it('the smaller device id wins, in whichever order the copies arrive', async () => {
    expect(alice.cert.deviceId < bob.cert.deviceId).toBe(true);
    await deleteTransaction(alice, server, spaceId, rent);
    server.serveOlderVersion(rent);
    await editTransaction(bob, server, spaceId, rent, -1, 'VND', 'cheap rent');
    expect(idsOf(alice)).toEqual([salary, coffee]);
    expect(idsOf(bob)).toEqual([salary, coffee, rent]);
    server.serveOlderVersion(rent);
    expect(idsOf(bob)).toEqual([salary, coffee]);
    expect(idsOf(alice)).toEqual([salary, coffee]);
  });

  it('a deletion by the larger device id loses to the edit', async () => {
    await deleteTransaction(bob, server, spaceId, rent);
    await editTransaction(alice, server, spaceId, rent, -1, 'VND', 'cheap rent');
    for (const client of [alice, bob]) expect(read(client).balances).toEqual({ VND: 954n });
  });
});

describe('deletion state', () => {
  it('follows the version it replaces and is kept by its writer and by a fresh reader', async () => {
    await editTransaction(alice, server, spaceId, rent, -600, 'VND', 'rent raised');
    await deleteTransaction(alice, server, spaceId, rent);
    expect(server.serverView(spaceId).find((r) => r.recordId === rent)?.version).toBe(3);
    const carol = await createClient('u_carol', server);
    shareWallet(alice, server, spaceId, carol.userId);
    acceptShare(carol, server, spaceId);
    read(carol);
    server.serveOlderVersion(rent);
    for (const client of [alice, carol]) {
      expect(read(client).rejections).toMatchObject([{ recordId: rent, code: 'rollback' }]);
      expect(idsOf(client)).toEqual([salary, coffee]);
    }
  });

  it('ignores the deletedAt hint of the server', () => {
    const { envelope } = server.rows(spaceId).find((r) => r.envelope.recordId === rent)!;
    server.push(envelope, true);
    expect(server.pull(spaceId)).toMatch(/"deletedAt":"/);
    expect(idsOf(bob)).toContain(rent);
  });
});

describe('the server attacks any record', () => {
  it('keeps the rollback warning while an older version is served, also after two swaps', async () => {
    await editTransaction(alice, server, spaceId, rent, -600, 'VND', 'rent raised');
    server.serveOlderVersion(rent);
    server.swapCiphertexts(rent, coffee);
    server.swapCiphertexts(rent, coffee);
    expect(server.servesOlderVersion()).toBe(true);
    server.restore();
    server.flipCiphertextByte(rent);
    expect(server.servesOlderVersion()).toBe(false);
  });

  it('swaps the last record with a deleted one', async () => {
    const last = await addTransaction(bob, server, spaceId, -120, 'VND', 'groceries');
    await deleteTransaction(alice, server, spaceId, coffee);
    read(alice);
    server.swapCiphertexts(coffee, last);
    const view = read(alice);
    expect(view.rejections.map((r) => [r.recordId, r.code])).toEqual([
      [last, 'bad_signature'],
      [coffee, 'bad_signature'],
    ]);
    expect(view.balances).toEqual({ VND: 380n });
  });

  it('flips a byte of an injected record, which has no older version', async () => {
    await injectUnknownDeviceRecord(server, spaceId, alice.userId);
    const injected = server.rows(spaceId).at(-1)!.envelope;
    server.flipCiphertextByte(injected.recordId);
    expect(server.rows(spaceId).at(-1)!.envelope.ciphertext).not.toEqual(injected.ciphertext);
    expect(read(bob).rejections).toHaveLength(1);
    expect(() => {
      server.serveOlderVersion(injected.recordId);
    }).toThrow(/only one version/);
  });
});
