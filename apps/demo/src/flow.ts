import * as v2 from '@moneta/crypto';
import {
  decodeRecord,
  encodePushRecord,
  parsePullEntry,
  PullPage,
  PushRequest,
  type PushRecord,
} from '@moneta/protocol';
import { fromBase64url, RecordInner, toBase64url, TransactionPayload } from '@moneta/schema';
import type { Envelope } from '@moneta/schema';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import { CURRENCIES, type Currency } from './currency.js';
import { DemoError } from './errors.js';

export { DemoError };

export const SERVER_NAME = 'demo.moneta.test';
export const SCHEMA_VERSION = 1;
export const EPOCH = 1;
const SHOWN_BYTE_CHARS = 16;
const MAX_NOTE_LENGTH = 200;
const BYTE_FIELDS = new Set(['prevHash', 'nonce', 'ciphertext', 'signature', 'ciphertextHash']);

// The demo formats only the currencies whose minor unit it knows.
const DemoTransaction = TransactionPayload.extend({ currency: z.enum(CURRENCIES) });

export type Transaction = z.infer<typeof DemoTransaction>;

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function shortenWire(json: string): string {
  const shorten = (key: string, value: unknown) =>
    BYTE_FIELDS.has(key) && typeof value === 'string' && value.length > SHOWN_BYTE_CHARS
      ? `${value.slice(0, SHOWN_BYTE_CHARS)}…`
      : value;
  return JSON.stringify(JSON.parse(json), shorten);
}

// The server's side of a push: only what survives the JSON round trip is stored.
function receivePush(envelope: v2.RecordEnvelope, seq: number, deleted: boolean): string {
  const body = JSON.stringify({ records: [encodePushRecord(envelope, deleted)] });
  const [record] = PushRequest.parse(JSON.parse(body)).records;
  const { deleted: purgeHint, ...columns } = record as PushRecord;
  const updatedAt = new Date().toISOString();
  const entry: Envelope = { ...columns, seq, updatedAt, deletedAt: purgeHint ? updatedAt : null };
  return JSON.stringify(entry);
}

const entryOf = (json: string) => JSON.parse(json) as Envelope;

interface DirectoryEntry {
  userId: string;
  serverName: string;
  umkPub: Uint8Array;
  uekPub: Uint8Array;
  uekSig: Uint8Array;
}

interface DeviceEntry {
  cert: v2.DeviceCert;
  certSig: Uint8Array;
}

interface KeyShare {
  spaceId: string;
  epoch: number;
  recipientUserId: string;
  senderUserId: string;
  enc: Uint8Array;
  ciphertext: Uint8Array;
}

interface StoredRow {
  seq: number;
  spaceId: string;
  recordId: string;
  json: string;
}

export interface ServedRow {
  seq: number;
  envelope: v2.RecordEnvelope;
  tampered: boolean;
}

export interface ServerViewRow {
  seq: number;
  spaceId: string;
  recordId: string;
  epoch: number;
  schemaVersion: number;
  authorDeviceId: string;
  version: number;
  devSeq: number;
  ciphertextBytes: number;
  wire: string;
  tampered: boolean;
}

/** In-memory stand-in for the server: a blob store and a relay that never holds a key. */
export class DemoServer {
  readonly #directory = new Map<string, DirectoryEntry>();
  readonly #devices = new Map<string, DeviceEntry>();
  readonly #history: StoredRow[] = [];
  readonly #overrides = new Map<string, string>();
  readonly #injected: StoredRow[] = [];
  readonly #malformed: StoredRow[] = [];
  readonly #keyShares: KeyShare[] = [];
  #seq = 0;

  publishIdentity(entry: DirectoryEntry): void {
    this.#directory.set(entry.userId, entry);
  }

  directory(userId: string): DirectoryEntry | undefined {
    return this.#directory.get(userId);
  }

  registerDevice(entry: DeviceEntry): void {
    this.#devices.set(entry.cert.deviceId, entry);
  }

  device(deviceId: string): DeviceEntry | undefined {
    return this.#devices.get(deviceId);
  }

  push(envelope: v2.RecordEnvelope, deleted = false): number {
    this.#history.push(this.#store(envelope, deleted));
    this.#overrides.delete(envelope.recordId);
    return this.#seq;
  }

  storeKeyShare(share: KeyShare): void {
    this.#keyShares.push(share);
  }

  keyShareFor(spaceId: string, recipientUserId: string): KeyShare | undefined {
    return this.#keyShares.find(
      (s) => s.spaceId === spaceId && s.recipientUserId === recipientUserId,
    );
  }

  pull(spaceId: string): string {
    const rows = [
      ...this.#served(spaceId),
      ...this.#malformed.filter((row) => row.spaceId === spaceId),
    ].sort((a, b) => a.seq - b.seq);
    const records = rows.map((row) => JSON.parse(row.json) as unknown);
    return JSON.stringify({ records, nextSeq: rows.at(-1)?.seq ?? 0, hasMore: false });
  }

  rows(spaceId: string): ServedRow[] {
    return this.#served(spaceId).map(({ seq, json, tampered }) => {
      const decoded = decodeRecord(entryOf(json));
      if (!decoded.ok) throw new DemoError('the server holds an entry that does not decode');
      return { seq, envelope: decoded.record, tampered };
    });
  }

  serverView(spaceId: string): ServerViewRow[] {
    const wire = new Map(this.#served(spaceId).map((row) => [row.seq, shortenWire(row.json)]));
    return this.rows(spaceId).map(({ seq, envelope: e, tampered }) => ({
      seq,
      spaceId: e.spaceId,
      recordId: e.recordId,
      epoch: e.epoch,
      schemaVersion: e.schemaVersion,
      authorDeviceId: e.authorDeviceId,
      version: e.version,
      devSeq: e.devSeq,
      ciphertextBytes: e.ciphertext.length,
      wire: wire.get(seq) ?? '',
      tampered,
    }));
  }

  malformedEntries(spaceId: string): string[] {
    return this.#malformed
      .filter((row) => row.spaceId === spaceId)
      .map((row) => shortenWire(row.json));
  }

  // Served with every pull until restore(), so that both clients see it.
  injectMalformedEntry(spaceId: string): void {
    const [first] = this.#served(spaceId);
    if (first === undefined) throw new DemoError('add a transaction first');
    this.#seq += 1;
    const entry = { ...entryOf(first.json), seq: this.#seq, unexpected: 'key' };
    this.#malformed.push({ ...first, seq: this.#seq, json: JSON.stringify(entry) });
  }

  flipCiphertextByte(recordId: string): void {
    const current = entryOf(this.#current(recordId));
    const bytes = fromBase64url(current.ciphertext) as Uint8Array;
    bytes[0] = (bytes[0] ?? 0) ^ 0x01;
    this.#override(recordId, { ...current, ciphertext: toBase64url(bytes) });
  }

  swapCiphertexts(recordIdA: string, recordIdB: string): void {
    if (recordIdA === recordIdB) throw new DemoError('pick two different records to swap');
    const a = entryOf(this.#current(recordIdA));
    const b = entryOf(this.#current(recordIdB));
    this.#override(recordIdA, { ...a, nonce: b.nonce, ciphertext: b.ciphertext });
    this.#override(recordIdB, { ...b, nonce: a.nonce, ciphertext: a.ciphertext });
  }

  serveOlderVersion(recordId: string): void {
    const versions = this.#versions(recordId);
    const latest = versions.at(-1);
    const older = versions.at(-2);
    if (latest === undefined) throw new DemoError(`no record ${recordId}`);
    if (older === undefined) throw new DemoError('this record has only one version: edit it first');
    this.#overrides.set(recordId, JSON.stringify({ ...entryOf(older.json), seq: latest.seq }));
  }

  servesOlderVersion(): boolean {
    return [...this.#overrides].some(([recordId, json]) => {
      const latest = this.#versions(recordId).at(-1);
      return latest !== undefined && entryOf(json).version < entryOf(latest.json).version;
    });
  }

  inject(envelope: v2.RecordEnvelope, device: DeviceEntry): void {
    this.#injected.push(this.#store(envelope));
    this.registerDevice(device);
  }

  restore(): void {
    this.#overrides.clear();
    this.#injected.length = 0;
    this.#malformed.length = 0;
  }

  #store(envelope: v2.RecordEnvelope, deleted = false): StoredRow {
    this.#seq += 1;
    const { spaceId, recordId } = envelope;
    return { seq: this.#seq, spaceId, recordId, json: receivePush(envelope, this.#seq, deleted) };
  }

  #served(spaceId: string): (StoredRow & { tampered: boolean })[] {
    const latest = new Map<string, StoredRow>();
    for (const row of this.#history) if (row.spaceId === spaceId) latest.set(row.recordId, row);
    const honest = [...latest.values()].map((row) => {
      const override = this.#overrides.get(row.recordId);
      return override === undefined
        ? { ...row, tampered: false }
        : { ...row, json: override, tampered: true };
    });
    const injected = this.#injected
      .filter((row) => row.spaceId === spaceId)
      .map((row) => ({
        ...row,
        json: this.#overrides.get(row.recordId) ?? row.json,
        tampered: true,
      }));
    return [...honest, ...injected].sort((a, b) => a.seq - b.seq);
  }

  #override(recordId: string, entry: Envelope): void {
    this.#overrides.set(recordId, JSON.stringify(entry));
  }

  #versions(recordId: string): StoredRow[] {
    return [...this.#history, ...this.#injected].filter((r) => r.recordId === recordId);
  }

  #current(recordId: string): string {
    const override = this.#overrides.get(recordId);
    if (override !== undefined) return override;
    const row = this.#versions(recordId).at(-1);
    if (row === undefined) throw new DemoError(`no record ${recordId}`);
    return row.json;
  }
}

interface Pinned {
  umkPub: Uint8Array;
  trust: v2.UmkTrust;
}

interface HeldTransaction {
  recordId: string;
  version: number;
  authorDeviceId: string;
  authorUserId: string;
  tx: Transaction;
}

interface HeldDeletion {
  recordId: string;
  version: number;
  authorDeviceId: string;
  authorUserId: string;
  tx: null;
}

type HeldRecord = HeldTransaction | HeldDeletion;

interface WalletState {
  spaceId: string;
  epoch: number;
  key: Uint8Array;
  members: Set<string>;
  devSeq: number;
  lastLink: v2.ChainLink | undefined;
  held: Map<string, HeldRecord>;
}

export interface DemoClient {
  userId: string;
  keys: v2.UserKeys;
  store: v2.MemoryKeyStore;
  cert: v2.DeviceCert;
  certSig: Uint8Array;
  pins: Map<string, Pinned>;
  wallets: Map<string, WalletState>;
}

export async function createClient(userId: string, server: DemoServer): Promise<DemoClient> {
  if (server.directory(userId) !== undefined) throw new DemoError(`${userId} already exists`);
  const keys = v2.generateUserKeys();
  const store = new v2.MemoryKeyStore();
  const dskPub = v2.publicKeyFromJwk(await store.generateSigningKey());
  const cert: v2.DeviceCert = {
    userId,
    serverName: SERVER_NAME,
    deviceId: v2.deriveDeviceId({ userId, serverName: SERVER_NAME }, dskPub),
    dskPub,
    securityLevel: store.securityLevel(),
    createdAt: Date.now(),
  };
  const certSig = v2.signObject(v2.deviceCertCodec, cert, keys.umk.secretKey);
  const binding = { userId, serverName: SERVER_NAME, uekPub: keys.uek.publicKey };
  const uekSig = v2.signObject(v2.uekBindingCodec, binding, keys.umk.secretKey);
  server.publishIdentity({ ...binding, umkPub: keys.umk.publicKey, uekSig });
  server.registerDevice({ cert, certSig });
  const pins = new Map<string, Pinned>([
    [userId, { umkPub: keys.umk.publicKey, trust: 'verified' }],
  ]);
  return { userId, keys, store, cert, certSig, pins, wallets: new Map() };
}

function wallet(client: DemoClient, spaceId: string): WalletState {
  const state = client.wallets.get(spaceId);
  if (state === undefined) throw new DemoError(`${client.userId} has no key for this wallet`);
  return state;
}

function newWallet(spaceId: string, key: Uint8Array, members: string[]): WalletState {
  return {
    spaceId,
    epoch: EPOCH,
    key,
    members: new Set(members),
    devSeq: 0,
    lastLink: undefined,
    held: new Map(),
  };
}

export function createWallet(client: DemoClient): string {
  const spaceId = uuidv7();
  client.wallets.set(spaceId, newWallet(spaceId, v2.generateSpaceKey(), [client.userId]));
  return spaceId;
}

async function writeRecord(
  client: DemoClient,
  server: DemoServer,
  state: WalletState,
  recordId: string,
  version: number,
  tx: Transaction | null,
): Promise<void> {
  const deleted = tx === null;
  const devSeq = state.devSeq + 1;
  const prevHash =
    state.lastLink === undefined
      ? v2.GENESIS_PREV_HASH
      : v2.recordHash(state.lastLink, state.lastLink.nonce, state.lastLink.ciphertextHash);
  const header: v2.RecordHeader = {
    spaceId: state.spaceId,
    recordId,
    epoch: state.epoch,
    schemaVersion: SCHEMA_VERSION,
    authorDeviceId: client.cert.deviceId,
    version,
    devSeq,
    prevHash,
  };
  const inner = { payload: tx, deleted, seen: {}, keyringHead: null };
  const envelope = await v2.encryptRecord(header, inner, state.key, client.store);
  server.push(envelope, deleted);
  state.devSeq = devSeq;
  state.lastLink = v2.chainLinkOf(envelope);
  const { userId: authorUserId, deviceId: authorDeviceId } = client.cert;
  const written = { recordId, version, authorDeviceId, authorUserId };
  state.held.set(recordId, deleted ? { ...written, tx: null } : { ...written, tx });
}

function checkedTransaction(
  amount: number,
  currency: Currency,
  note: string,
  occurredAt: number,
): Transaction {
  if (note.length > MAX_NOTE_LENGTH) throw new DemoError('invalid transaction: note too long');
  const parsed = DemoTransaction.safeParse({
    kind: 'transaction',
    amount,
    currency,
    note,
    occurredAt,
  });
  if (!parsed.success)
    throw new DemoError(`invalid transaction: ${parsed.error.issues[0]?.message ?? 'unknown'}`);
  return parsed.data;
}

export async function addTransaction(
  client: DemoClient,
  server: DemoServer,
  spaceId: string,
  amount: number,
  currency: Currency,
  note: string,
): Promise<string> {
  const state = wallet(client, spaceId);
  const tx = checkedTransaction(amount, currency, note, Date.now());
  const recordId = uuidv7();
  await writeRecord(client, server, state, recordId, 1, tx);
  return recordId;
}

function heldTransaction(state: WalletState, recordId: string): HeldTransaction {
  const held = state.held.get(recordId);
  if (held === undefined) throw new DemoError('read the wallet before changing this record');
  if (held.tx === null) throw new DemoError('this transaction was already deleted');
  return held;
}

export async function deleteTransaction(
  client: DemoClient,
  server: DemoServer,
  spaceId: string,
  recordId: string,
): Promise<void> {
  const state = wallet(client, spaceId);
  const { version } = heldTransaction(state, recordId);
  await writeRecord(client, server, state, recordId, version + 1, null);
}

export async function editTransaction(
  client: DemoClient,
  server: DemoServer,
  spaceId: string,
  recordId: string,
  amount: number,
  currency: Currency,
  note: string,
): Promise<void> {
  const state = wallet(client, spaceId);
  const held = heldTransaction(state, recordId);
  const tx = checkedTransaction(amount, currency, note, held.tx.occurredAt);
  await writeRecord(client, server, state, recordId, held.version + 1, tx);
}

type PinCheck =
  { kind: 'pinned'; pinned: Pinned } | { kind: 'unknown_user' } | { kind: 'identity_changed' };

function checkIdentity(client: DemoClient, server: DemoServer, userId: string): PinCheck {
  const entry = server.directory(userId);
  if (entry === undefined) return { kind: 'unknown_user' };
  const pinned = client.pins.get(userId);
  const check = v2.checkPin(
    pinned === undefined ? undefined : { userId, serverName: SERVER_NAME, umkPub: pinned.umkPub },
    { userId, serverName: entry.serverName, umkPub: entry.umkPub },
  );
  if (check === 'changed') return { kind: 'identity_changed' };
  if (pinned !== undefined) return { kind: 'pinned', pinned };
  const firstUse: Pinned = { umkPub: entry.umkPub, trust: 'pinned' };
  client.pins.set(userId, firstUse);
  return { kind: 'pinned', pinned: firstUse };
}

function pinnedIdentity(client: DemoClient, server: DemoServer, userId: string): Pinned {
  const check = checkIdentity(client, server, userId);
  if (check.kind === 'unknown_user') throw new DemoError(`the server knows no user ${userId}`);
  if (check.kind === 'identity_changed')
    throw new DemoError(
      `${userId}'s identity key changed: compare the SAS again before trusting it`,
    );
  return check.pinned;
}

export function shareWallet(
  client: DemoClient,
  server: DemoServer,
  spaceId: string,
  recipientUserId: string,
): void {
  const state = wallet(client, spaceId);
  if (recipientUserId === client.userId) throw new DemoError('cannot share a wallet with yourself');
  const pinned = pinnedIdentity(client, server, recipientUserId);
  const entry = server.directory(recipientUserId);
  if (entry === undefined) throw new DemoError(`the server knows no user ${recipientUserId}`);
  const binding = { userId: entry.userId, serverName: entry.serverName, uekPub: entry.uekPub };
  // INVARIANT #13: seal only to a UEK signed by the UMK this client pinned.
  if (!v2.verifyObject(v2.uekBindingCodec, binding, entry.uekSig, pinned.umkPub).ok)
    throw new DemoError(`${recipientUserId}'s encryption key is not signed by the pinned identity`);
  const info = v2.spaceKeyInfo({
    spaceId,
    epoch: state.epoch,
    userId: recipientUserId,
    serverName: SERVER_NAME,
  });
  const sealed = v2.sealKey(entry.uekPub, info, state.key);
  server.storeKeyShare({
    spaceId,
    epoch: state.epoch,
    recipientUserId,
    senderUserId: client.userId,
    enc: sealed.enc,
    ciphertext: sealed.ciphertext,
  });
  state.members.add(recipientUserId);
}

export function acceptShare(client: DemoClient, server: DemoServer, spaceId: string): void {
  if (client.wallets.has(spaceId)) throw new DemoError('this wallet is already open');
  const share = server.keyShareFor(spaceId, client.userId);
  if (share === undefined) throw new DemoError('no key was shared with you for this wallet');
  pinnedIdentity(client, server, share.senderUserId);
  const info = v2.spaceKeyInfo({
    spaceId,
    epoch: share.epoch,
    userId: client.userId,
    serverName: SERVER_NAME,
  });
  let key: Uint8Array;
  try {
    key = v2.openKey(client.keys.uek.secretKey, info, share.enc, share.ciphertext);
  } catch (e) {
    if (e instanceof v2.HpkeError) throw new DemoError('the shared key does not open: tampered');
    throw e;
  }
  client.wallets.set(spaceId, newWallet(spaceId, key, [share.senderUserId, client.userId]));
}

const REJECTION_TEXT: Record<v2.RecordErrorCode | 'unknown_device' | 'identity_changed', string> = {
  malformed: 'malformed envelope',
  bad_signature: 'signature does not match: the server changed the record',
  bad_device_cert: 'device certificate does not chain to the author’s identity key',
  untrusted_author: 'author identity is not pinned or verified',
  no_write_rights: 'author is not a member of this wallet',
  bad_ciphertext: 'ciphertext does not decrypt with the wallet key',
  bad_payload: 'decrypted payload is invalid',
  rollback: 'older version than one already seen: rollback refused',
  equivocation: 'device history forked',
  revoked_device: 'signed by a revoked device after its cutoff',
  unknown_device: 'signed by a device the server cannot show a certificate for',
  identity_changed: 'author’s identity key differs from the pinned one: compare the SAS again',
};

export type RejectionCode = keyof typeof REJECTION_TEXT;

// A malformed pull entry has no seq or record id that could be trusted.
export interface Rejection {
  seq?: number;
  recordId?: string;
  code: RejectionCode;
  message: string;
}

// A valid record written by a newer app version: held, shown as unreadable, never decrypted.
export interface UnreadableRecord {
  seq: number;
  recordId: string;
  format: number;
}

export interface WalletView {
  transactions: HeldTransaction[];
  balances: Partial<Record<Currency, bigint>>;
  rejections: Rejection[];
  unreadable: UnreadableRecord[];
}

function verifyRow(
  client: DemoClient,
  server: DemoServer,
  state: WalletState,
  envelope: v2.RecordEnvelope,
): HeldRecord | v2.NewerFormatRecord {
  const device = server.device(envelope.authorDeviceId);
  if (device === undefined) throw new RejectedRow('unknown_device');
  if (!v2.deviceIdMatches(device.cert)) throw new RejectedRow('bad_device_cert');
  const authorUserId = device.cert.userId;
  const identity = checkIdentity(client, server, authorUserId);
  if (identity.kind === 'unknown_user') throw new RejectedRow('untrusted_author');
  if (identity.kind === 'identity_changed') throw new RejectedRow('identity_changed');
  const { pinned } = identity;
  const reading = v2.verifyRecord(envelope, {
    cert: device.cert,
    certSig: device.certSig,
    author: { userId: authorUserId, serverName: SERVER_NAME, ...pinned },
    canWrite: (user, epoch) => epoch === state.epoch && state.members.has(user.userId),
    keys: [state.key],
  });
  v2.checkRollback(state.held.get(envelope.recordId)?.version, envelope.version);
  if (reading.status === 'newer_format') return reading;
  const inner = RecordInner.safeParse(reading.inner);
  if (!inner.success) throw new RejectedRow('bad_payload');
  const { recordId, version, authorDeviceId } = envelope;
  if (inner.data.deleted) {
    // Version 1 has nothing to delete.
    if (version === 1) throw new RejectedRow('bad_payload');
    return { recordId, version, authorDeviceId, authorUserId, tx: null };
  }
  const tx = DemoTransaction.safeParse(inner.data.payload);
  if (!tx.success) throw new RejectedRow('bad_payload');
  return { recordId, version, authorDeviceId, authorUserId, tx: tx.data };
}

// docs/sync-protocol.md § Conflicts: at equal versions the smaller device id wins.
function losesTieBreak(candidate: HeldRecord, held: HeldRecord | undefined): boolean {
  return held?.version === candidate.version && held.authorDeviceId < candidate.authorDeviceId;
}

class RejectedRow extends Error {
  constructor(readonly code: RejectionCode) {
    super(code);
  }
}

export function readWallet(client: DemoClient, server: DemoServer, spaceId: string): WalletView {
  const state = wallet(client, spaceId);
  const rejections: Rejection[] = [];
  const unreadable: UnreadableRecord[] = [];
  const reject = (code: RejectionCode, at: Pick<Rejection, 'seq' | 'recordId'> = {}) => {
    rejections.push({ ...at, code, message: REJECTION_TEXT[code] });
  };
  for (const value of PullPage.parse(JSON.parse(server.pull(spaceId))).records) {
    const parsed = parsePullEntry(value, spaceId);
    const decoded = parsed.ok ? decodeRecord(parsed.entry) : parsed;
    if (!parsed.ok || !decoded.ok) {
      reject('malformed');
      continue;
    }
    const { seq } = parsed.entry as Envelope;
    const envelope = decoded.record;
    try {
      const verified = verifyRow(client, server, state, envelope);
      if ('status' in verified) {
        unreadable.push({ seq, recordId: envelope.recordId, format: verified.format });
        continue;
      }
      if (!losesTieBreak(verified, state.held.get(verified.recordId)))
        state.held.set(verified.recordId, verified);
    } catch (e) {
      const code = e instanceof RejectedRow || e instanceof v2.RecordError ? e.code : undefined;
      if (code === undefined) throw e;
      reject(code, { seq, recordId: envelope.recordId });
    }
  }
  const transactions = [...state.held.values()].filter((held) => held.tx !== null);
  const balances: WalletView['balances'] = {};
  for (const { tx } of transactions)
    balances[tx.currency] = (balances[tx.currency] ?? 0n) + BigInt(tx.amount);
  return { transactions, balances, rejections, unreadable };
}

export async function injectUnknownDeviceRecord(
  server: DemoServer,
  spaceId: string,
  impersonatedUserId: string,
): Promise<void> {
  const attacker = v2.generateUserKeys();
  const store = new v2.MemoryKeyStore();
  const dskPub = v2.publicKeyFromJwk(await store.generateSigningKey());
  const cert: v2.DeviceCert = {
    userId: impersonatedUserId,
    serverName: SERVER_NAME,
    deviceId: v2.deriveDeviceId({ userId: impersonatedUserId, serverName: SERVER_NAME }, dskPub),
    dskPub,
    securityLevel: store.securityLevel(),
    createdAt: Date.now(),
  };
  const certSig = v2.signObject(v2.deviceCertCodec, cert, attacker.umk.secretKey);
  const header: v2.RecordHeader = {
    spaceId,
    recordId: uuidv7(),
    epoch: EPOCH,
    schemaVersion: SCHEMA_VERSION,
    authorDeviceId: cert.deviceId,
    version: 1,
    devSeq: 1,
    prevHash: v2.GENESIS_PREV_HASH,
  };
  const payload = checkedTransaction(999_999_999, 'VND', 'injected', Date.now());
  const inner = { payload, deleted: false, seen: {}, keyringHead: null };
  const envelope = await v2.encryptRecord(header, inner, v2.generateSpaceKey(), store);
  server.inject(envelope, { cert, certSig });
}

export interface SasComparison {
  emojiA: string[];
  emojiB: string[];
  digitsA: number[];
  digitsB: number[];
  match: boolean;
}

function participant(client: DemoClient, userId: string): v2.SasParticipant {
  const pinned = client.pins.get(userId);
  if (pinned === undefined) throw new DemoError(`${client.userId} has not pinned ${userId} yet`);
  return { userId, serverName: SERVER_NAME, umkPub: pinned.umkPub };
}

const emojiOf = (sas: Uint8Array) => v2.sasEmoji(sas).map((e) => `${e.emoji} ${e.name}`);

export function compareSas(a: DemoClient, b: DemoClient): SasComparison {
  if (a.userId === b.userId) throw new DemoError('SAS needs two different users');
  const transactionId = uuidv7();
  const ekA = v2.generateSasKeyPair();
  const commitment = v2.sasCommitment(transactionId, ekA.publicKey);
  const ekB = v2.generateSasKeyPair();
  const common = { transactionId, epkA: ekA.publicKey, epkB: ekB.publicKey };
  const sasA = v2.deriveSas({
    ...common,
    ownSecret: ekA.secretKey,
    a: participant(a, a.userId),
    b: participant(a, b.userId),
  });
  const sasB = v2.deriveSas({
    ...common,
    ownSecret: ekB.secretKey,
    a: participant(b, a.userId),
    b: participant(b, b.userId),
    commitment,
  });
  const result = {
    emojiA: emojiOf(sasA),
    emojiB: emojiOf(sasB),
    digitsA: v2.sasDigits(sasA),
    digitsB: v2.sasDigits(sasB),
  };
  const match = result.digitsA.join() === result.digitsB.join();
  if (match) {
    markVerified(a, b.userId);
    markVerified(b, a.userId);
  }
  return { ...result, match };
}

function markVerified(client: DemoClient, userId: string): void {
  const pinned = client.pins.get(userId);
  if (pinned !== undefined) client.pins.set(userId, { ...pinned, trust: 'verified' });
}
