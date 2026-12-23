import { beforeEach, describe, expect, it } from 'vitest';
import * as v2 from '@moneta/crypto';
import { PullPage } from '@moneta/protocol';
import { Envelope, TransactionPayload } from '@moneta/schema';
import { v7 as uuidv7 } from 'uuid';
import {
  acceptShare,
  addTransaction,
  createClient,
  createWallet,
  DemoError,
  DemoServer,
  editTransaction,
  readWallet,
  shareWallet,
  shortenWire,
  type DemoClient,
} from '../src/flow.js';

let server: DemoServer;
let alice: DemoClient;
let bob: DemoClient;
let spaceId: string;
let coffee: string;

beforeEach(async () => {
  server = new DemoServer();
  alice = await createClient('u_alice', server);
  bob = await createClient('u_bob', server);
  spaceId = createWallet(alice);
  await addTransaction(alice, server, spaceId, 1_000_000, 'VND', 'salary');
  coffee = await addTransaction(alice, server, spaceId, -45_000, 'VND', 'coffee');
  shareWallet(alice, server, spaceId, bob.userId);
  acceptShare(bob, server, spaceId);
});

const BALANCE = { VND: 955_000n };
const page = () => PullPage.parse(JSON.parse(server.pull(spaceId)));

async function pushRaw(payload: unknown, deleted = false): Promise<void> {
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
  const inner = { payload, deleted, seen: {}, keyringHead: null };
  const key = bob.wallets.get(spaceId)!.key;
  server.push(await v2.encryptRecord(header, inner, key, bob.store));
}

describe('wire format', () => {
  it('serves stored entries that parse as Envelope, without plaintext', () => {
    const { records, nextSeq, hasMore } = page();
    const entries = records.map((r) => Envelope.parse(r));
    expect(entries.map((e) => e.seq)).toEqual([1, 2]);
    expect({ nextSeq, hasMore }).toEqual({ nextSeq: 2, hasMore: false });
    expect(server.pull(spaceId)).not.toMatch(/coffee|amount|VND/);
  });

  it('a pushed record read back through the wire verifies', () => {
    const view = readWallet(bob, server, spaceId);
    expect(view.rejections).toEqual([]);
    expect(view.balances).toEqual(BALANCE);
    for (const { tx } of view.transactions)
      expect(TransactionPayload.parse(tx).kind).toBe('transaction');
  });

  it('an edit keeps occurredAt', async () => {
    const before = readWallet(alice, server, spaceId).transactions[1]!.tx.occurredAt;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await editTransaction(alice, server, spaceId, coffee, -50_000, 'VND', 'coffee x2');
    expect(readWallet(bob, server, spaceId).transactions[1]!.tx.occurredAt).toBe(before);
  });

  it('the server view shows the wire JSON with byte fields shortened', () => {
    const [row] = server.serverView(spaceId);
    const shown = JSON.parse(row!.wire) as Record<string, string>;
    const stored = Envelope.parse(page().records[0]);
    expect(shown.recordId).toBe(stored.recordId);
    expect(shown.ciphertext).toBe(`${stored.ciphertext.slice(0, 16)}…`);
    expect(shown.signature).toBe(`${stored.signature.slice(0, 16)}…`);
  });

  it('shortenWire keeps short values and refuses text that is not JSON', () => {
    expect(shortenWire('{"nonce":"abc","seq":1}')).toBe('{"nonce":"abc","seq":1}');
    expect(() => shortenWire('{')).toThrow(SyntaxError);
  });

  it('push refuses an envelope the wire schema does not accept and stores nothing', () => {
    const [row] = server.rows(spaceId);
    expect(() => server.push({ ...row!.envelope, nonce: new Uint8Array(3) })).toThrow(/nonce/);
    expect(() => server.push({ ...row!.envelope, recordId: 'x' })).toThrow(/recordId/);
    expect(page().records).toHaveLength(2);
  });
});

describe('malformed pull entry', () => {
  it('is rejected once while every honest record still reads', () => {
    server.injectMalformedEntry(spaceId);
    expect(page().records).toHaveLength(3);
    for (const client of [alice, bob]) {
      const view = readWallet(client, server, spaceId);
      expect(view.rejections).toEqual([{ code: 'malformed', message: 'malformed envelope' }]);
      expect(view.transactions).toHaveLength(2);
      expect(view.balances).toEqual(BALANCE);
    }
    expect(server.malformedEntries(spaceId)).toEqual([expect.stringContaining('"unexpected"')]);
    expect(server.malformedEntries('other')).toEqual([]);
  });

  it('restore removes it', () => {
    server.injectMalformedEntry(spaceId);
    server.restore();
    expect(page().records).toHaveLength(2);
    expect(readWallet(bob, server, spaceId).rejections).toEqual([]);
  });

  it('an entry of another space is rejected', () => {
    const other = createWallet(alice);
    const foreign = server.pull(spaceId);
    server.pull = () => foreign;
    const view = readWallet(alice, server, other);
    expect(view.rejections.map((r) => r.code)).toEqual(['malformed', 'malformed']);
  });

  it('needs a record to copy', () => {
    expect(() => {
      server.injectMalformedEntry(createWallet(alice));
    }).toThrow(DemoError);
  });
});

describe('payload validation', () => {
  const good = { kind: 'transaction', amount: -1, currency: 'VND', occurredAt: 1 };

  it('accepts a minimal v2 transaction', async () => {
    await pushRaw(good);
    expect(readWallet(alice, server, spaceId).balances).toEqual({ VND: 954_999n });
  });

  it.each([
    ['a float amount', { ...good, amount: 1.5 }, false],
    ['no kind', { ...good, kind: undefined }, false],
    ['no occurredAt', { ...good, occurredAt: undefined }, false],
    ['an unsupported currency', { ...good, currency: 'GBP' }, false],
    ['a deletion', null, true],
  ])('%s is bad_payload', async (_name, payload, deleted) => {
    await pushRaw(JSON.parse(JSON.stringify(payload)), deleted);
    const view = readWallet(alice, server, spaceId);
    expect(view.rejections).toMatchObject([{ code: 'bad_payload' }]);
    expect(view.balances).toEqual(BALANCE);
  });

  it('a payload on a deleted record cannot be written', async () => {
    await expect(pushRaw(good, true)).rejects.toMatchObject({ code: 'bad_payload' });
  });
});
