import { describe, expect, it } from 'vitest';
import * as root from '../src/index.js';
import { open, seal } from '../src/aead.js';
import { pad, text } from '../src/encoding.js';
import { parseInner } from '../src/record-inner.js';

const SPACE = '01890a5d-ac96-774b-bcce-b30200000a01';
const DEVICE = '01890a5d-ac96-774b-bcce-b30200000001';
const alice = { userId: 'u_alice', serverName: 'a.example' };
const bob = { userId: 'u_bob', serverName: 'b.example' };
const store = new root.MemoryKeyStore();
await store.generateSigningKey();
function recipient(user: root.UserRef): root.BundleRecipient {
  const { uek, umk } = root.generateUserKeys();
  const binding = { ...user, uekPub: uek.publicKey };
  const uekBindingSig = root.signObject(root.uekBindingCodec, binding, umk.secretKey);
  return { ...binding, umkPub: umk.publicKey, uekBindingSig, trust: 'pinned' };
}
const recipients = [recipient(alice), recipient(bob)];
const writer = { user: alice, deviceId: DEVICE, store };
const counters = { devSeq: 0, prevHash: root.GENESIS_PREV_HASH };
const start = { spaceId: SPACE, seen: {}, counters };
const genesis = await root.buildGenesis(writer, start, recipients[0]!);
const epochOf = (built: root.BuiltTransition) => built.records.at(-1)!;
function view(built: root.BuiltTransition): root.KeyringView {
  const { counters, state, ek } = built;
  return { ...start, counters, state, ek, parent: root.chainLinkOf(epochOf(built)), recipients };
}
const add = { ...bob, role: 'member', history: 'all' } as const;
const added = await root.buildTransition(writer, view(genesis), { adds: [add] });
const removed = await root.buildTransition(writer, view(added), { removes: [bob] });
const record = epochOf(removed);
const pub = root.kPub(SPACE);
const aad = root.recordAad(record);
const inner = parseInner(open(pub, record.nonce, record.ciphertext, aad));
const payload = inner.payload as root.EpochPayload;
const raw = (plaintext: Uint8Array, key = pub) => ({ ...record, ...seal(key, plaintext, aad) });
const encoded = (value: unknown, key = pub) => raw(pad(text(JSON.stringify(value))), key);
const flip = (bytes: Uint8Array) => bytes.map((v, i) => (i === 0 ? v ^ 1 : v));

describe('epochMemberHints', () => {
  it('returns only user references from each epoch, even before signature verification', () => {
    expect(root.epochMemberHints(epochOf(genesis))).toEqual([alice]);
    expect(root.epochMemberHints(epochOf(added))).toEqual([alice, bob]);
    expect(root.epochMemberHints(record)).toEqual([alice]);
    expect(root.epochMemberHints({ ...record, signature: flip(record.signature) })).toEqual([
      alice,
    ]);
    expect(root).not.toHaveProperty('parseInner');
    expect(root).not.toHaveProperty('validInner');
  });

  it('rejects EK ciphertext and non-epoch payloads under the public key', () => {
    expect(root.epochMemberHints(encoded(inner, removed.ek))).toEqual([]);
    const membership = { kind: 'membership', ...bob, action: 'remove', role: 'member' };
    expect(root.epochMemberHints(encoded({ ...inner, payload: membership }))).toEqual([]);
    expect(root.epochMemberHints(encoded({ ...inner, payload: null, deleted: true }))).toEqual([]);
    expect(root.epochMemberHints(removed.records[0]!)).toEqual([]);
  });

  it.each([0, 2, 1.5, NaN])('rejects format %s even for valid public ciphertext', (format) => {
    expect(root.epochMemberHints({ ...record, format })).toEqual([]);
  });

  it.each([
    { spaceId: DEVICE },
    { recordId: DEVICE },
    { authorDeviceId: SPACE },
    { epoch: record.epoch + 1 },
    { schemaVersion: record.schemaVersion + 1 },
    { version: record.version + 1 },
    { devSeq: record.devSeq + 1 },
    { prevHash: flip(record.prevHash) },
  ])('rejects changed AAD fields %j', (change) => {
    expect(root.epochMemberHints({ ...record, ...change })).toEqual([]);
  });

  it('rejects tampering, malformed envelopes, padding and JSON', () => {
    expect(root.epochMemberHints({ ...record, ciphertext: flip(record.ciphertext) })).toEqual([]);
    expect(root.epochMemberHints({ ...record, nonce: flip(record.nonce) })).toEqual([]);
    expect(root.epochMemberHints({ ...record, signature: new Uint8Array(0) })).toEqual([]);
    expect(root.epochMemberHints({ ...record, ciphertext: new Uint8Array(0) })).toEqual([]);
    expect(root.epochMemberHints({} as root.RecordEnvelope)).toEqual([]);
    expect(root.epochMemberHints(raw(new Uint8Array(256)))).toEqual([]);
    expect(root.epochMemberHints(raw(pad(text('{'))))).toEqual([]);
  });

  it.each([
    { ...inner, seen: { [DEVICE]: 0 } },
    { ...inner, deleted: true },
    { ...inner, extra: true },
    { ...inner, keyringHead: {} },
    { ...inner, payload: { ...payload, sealed: [...payload.sealed, payload.sealed[0]] } },
    { ...inner, payload: { ...payload, sealed: [{ ...payload.sealed[0], role: 'unknown' }] } },
    { ...inner, payload: { ...payload, sealed: [{ ...payload.sealed[0], enc: 'bad' }] } },
  ])('rejects malformed inner or payload %j', (bad) => {
    expect(root.epochMemberHints(encoded(bad))).toEqual([]);
  });
});
