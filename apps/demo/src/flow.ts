import * as v2 from '@moneta/crypto';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';

export const SERVER_NAME = 'demo.moneta.test';
export const SCHEMA_VERSION = 1;
export const EPOCH = 1;
export const CURRENCY = 'VND';
const CIPHERTEXT_PREVIEW_BYTES = 16;

export class DemoError extends Error {
  override readonly name = 'DemoError';
}

const transactionSchema = z
  .object({
    amount: z.number().int().refine(Number.isSafeInteger, 'amount out of range'),
    currency: z.literal(CURRENCY),
    note: z.string().max(200),
  })
  .strict();

export type Transaction = z.infer<typeof transactionSchema>;

export function parseAmount(input: string): number {
  const trimmed = input.trim();
  if (!/^-?\d+$/.test(trimmed)) throw new DemoError('amount must be a whole number of đồng');
  const amount = Number(trimmed);
  if (!Number.isSafeInteger(amount) || amount === 0)
    throw new DemoError('amount must be a non-zero safe integer');
  return amount;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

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
  envelope: v2.RecordEnvelope;
}

export interface ServedRow extends StoredRow {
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
  ciphertextPrefix: string;
  tampered: boolean;
}

/** In-memory stand-in for the server: a blob store and a relay that never holds a key. */
export class DemoServer {
  readonly #directory = new Map<string, DirectoryEntry>();
  readonly #devices = new Map<string, DeviceEntry>();
  readonly #history: StoredRow[] = [];
  readonly #overrides = new Map<string, v2.RecordEnvelope>();
  readonly #injected: StoredRow[] = [];
  readonly #rolledBack = new Set<string>();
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

  push(envelope: v2.RecordEnvelope): number {
    this.#seq += 1;
    this.#history.push({ seq: this.#seq, envelope });
    this.#overrides.delete(envelope.recordId);
    this.#rolledBack.delete(envelope.recordId);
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

  rows(spaceId: string): ServedRow[] {
    const latest = new Map<string, StoredRow>();
    for (const row of this.#history)
      if (row.envelope.spaceId === spaceId) latest.set(row.envelope.recordId, row);
    const honest = [...latest.values()].map((row) => {
      const override = this.#overrides.get(row.envelope.recordId);
      return override === undefined
        ? { ...row, tampered: false }
        : { seq: row.seq, envelope: override, tampered: true };
    });
    const injected = this.#injected
      .filter((row) => row.envelope.spaceId === spaceId)
      .map((row) => ({ ...row, tampered: true }));
    return [...honest, ...injected].sort((a, b) => a.seq - b.seq);
  }

  serverView(spaceId: string): ServerViewRow[] {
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
      ciphertextPrefix: toHex(e.ciphertext.subarray(0, CIPHERTEXT_PREVIEW_BYTES)),
      tampered,
    }));
  }

  flipCiphertextByte(recordId: string): void {
    const current = this.#current(recordId);
    const ciphertext = current.ciphertext.slice();
    ciphertext[0] = (ciphertext[0] ?? 0) ^ 0x01;
    this.#overrides.set(recordId, { ...current, ciphertext });
    this.#rolledBack.delete(recordId);
  }

  swapCiphertexts(recordIdA: string, recordIdB: string): void {
    if (recordIdA === recordIdB) throw new DemoError('pick two different records to swap');
    const a = this.#current(recordIdA);
    const b = this.#current(recordIdB);
    this.#overrides.set(recordIdA, { ...a, nonce: b.nonce, ciphertext: b.ciphertext });
    this.#overrides.set(recordIdB, { ...b, nonce: a.nonce, ciphertext: a.ciphertext });
    this.#rolledBack.delete(recordIdA);
    this.#rolledBack.delete(recordIdB);
  }

  serveOlderVersion(recordId: string): void {
    const versions = this.#history.filter((r) => r.envelope.recordId === recordId);
    const latest = versions.at(-1);
    const older = versions.at(-2);
    if (latest === undefined) throw new DemoError(`no record ${recordId}`);
    if (older === undefined) throw new DemoError('this record has only one version: edit it first');
    this.#overrides.set(recordId, older.envelope);
    this.#rolledBack.add(recordId);
  }

  servesOlderVersion(): boolean {
    return this.#rolledBack.size > 0;
  }

  inject(envelope: v2.RecordEnvelope, device: DeviceEntry): void {
    this.#seq += 1;
    this.#injected.push({ seq: this.#seq, envelope });
    this.registerDevice(device);
  }

  restore(): void {
    this.#overrides.clear();
    this.#rolledBack.clear();
    this.#injected.length = 0;
  }

  #current(recordId: string): v2.RecordEnvelope {
    const override = this.#overrides.get(recordId);
    if (override !== undefined) return override;
    const row = this.#history.findLast((r) => r.envelope.recordId === recordId);
    if (row === undefined) throw new DemoError(`no record ${recordId}`);
    return row.envelope;
  }
}

interface Pinned {
  umkPub: Uint8Array;
  trust: v2.UmkTrust;
}

interface HeldTransaction {
  recordId: string;
  version: number;
  authorUserId: string;
  tx: Transaction;
}

interface WalletState {
  spaceId: string;
  epoch: number;
  key: Uint8Array;
  members: Set<string>;
  devSeq: number;
  lastLink: v2.ChainLink | undefined;
  held: Map<string, HeldTransaction>;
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
  const cert: v2.DeviceCert = {
    userId,
    serverName: SERVER_NAME,
    deviceId: uuidv7(),
    dskPub: v2.publicKeyFromJwk(await store.generateSigningKey()),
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
  tx: Transaction,
): Promise<void> {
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
  const inner = { payload: tx, deleted: false, seen: {}, keyringHead: null };
  const envelope = await v2.encryptRecord(header, inner, state.key, client.store);
  server.push(envelope);
  state.devSeq = devSeq;
  state.lastLink = v2.chainLinkOf(envelope);
  state.held.set(recordId, { recordId, version, authorUserId: client.userId, tx });
}

function checkedTransaction(amount: number, note: string): Transaction {
  const parsed = transactionSchema.safeParse({ amount, currency: CURRENCY, note });
  if (!parsed.success)
    throw new DemoError(`invalid transaction: ${parsed.error.issues[0]?.message ?? 'unknown'}`);
  return parsed.data;
}

export async function addTransaction(
  client: DemoClient,
  server: DemoServer,
  spaceId: string,
  amount: number,
  note: string,
): Promise<string> {
  const state = wallet(client, spaceId);
  const tx = checkedTransaction(amount, note);
  const recordId = uuidv7();
  await writeRecord(client, server, state, recordId, 1, tx);
  return recordId;
}

export async function editTransaction(
  client: DemoClient,
  server: DemoServer,
  spaceId: string,
  recordId: string,
  amount: number,
  note: string,
): Promise<void> {
  const state = wallet(client, spaceId);
  const held = state.held.get(recordId);
  if (held === undefined) throw new DemoError('read the wallet before editing this record');
  const tx = checkedTransaction(amount, note);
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

export interface Rejection {
  seq: number;
  recordId: string;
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
  balance: number;
  rejections: Rejection[];
  unreadable: UnreadableRecord[];
}

function verifyRow(
  client: DemoClient,
  server: DemoServer,
  state: WalletState,
  envelope: v2.RecordEnvelope,
): HeldTransaction | v2.NewerFormatRecord {
  const device = server.device(envelope.authorDeviceId);
  if (device === undefined) throw new RejectedRow('unknown_device');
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
  const { inner } = reading;
  const tx = transactionSchema.safeParse(inner.payload);
  if (!tx.success || inner.deleted) throw new RejectedRow('bad_payload');
  return { recordId: envelope.recordId, version: envelope.version, authorUserId, tx: tx.data };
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
  for (const { seq, envelope } of server.rows(spaceId)) {
    try {
      const verified = verifyRow(client, server, state, envelope);
      if ('status' in verified) {
        unreadable.push({ seq, recordId: envelope.recordId, format: verified.format });
        continue;
      }
      state.held.set(verified.recordId, verified);
    } catch (e) {
      const code = e instanceof RejectedRow || e instanceof v2.RecordError ? e.code : undefined;
      if (code === undefined) throw e;
      rejections.push({ seq, recordId: envelope.recordId, code, message: REJECTION_TEXT[code] });
    }
  }
  const transactions = [...state.held.values()];
  const balance = transactions.reduce((sum, t) => sum + t.tx.amount, 0);
  return { transactions, balance, rejections, unreadable };
}

export async function injectUnknownDeviceRecord(
  server: DemoServer,
  spaceId: string,
  impersonatedUserId: string,
): Promise<void> {
  const attacker = v2.generateUserKeys();
  const store = new v2.MemoryKeyStore();
  const cert: v2.DeviceCert = {
    userId: impersonatedUserId,
    serverName: SERVER_NAME,
    deviceId: uuidv7(),
    dskPub: v2.publicKeyFromJwk(await store.generateSigningKey()),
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
  const payload: Transaction = { amount: 999_999_999, currency: CURRENCY, note: 'injected' };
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
