import { checkPin, deviceRevocationCodec, umkRotationCodec } from '@moneta/crypto';
import { uekBindingCodec, type Pin, type PinCheck, type RecordEnvelope } from '@moneta/crypto';
import type { SignedRevocation, SignedRotation, UserRef } from '@moneta/crypto';
import { z } from 'zod';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const token = z.string().regex(/^[\x21-\x7e]{1,512}$/);
const uint = z.number().int().nonnegative();
const bytes = (length?: number) =>
  z
    .instanceof(Uint8Array)
    .refine((b) => length === undefined || b.length === length)
    // structuredClone would keep the whole buffer behind a subarray.
    .transform((b): Uint8Array => new Uint8Array(b));
const identity = { userId: z.string(), serverName: z.string() };
const validUser = (u: UserRef) => uekBindingCodec.valid({ ...u, uekPub: new Uint8Array(32) });
const userRef = z.strictObject(identity).refine(validUser);
const pinSchema = z.strictObject({ ...identity, umkPub: bytes(32) }).refine(validUser);
const serverName = z.string().refine((name) => validUser({ userId: 'u_a', serverName: name }));

// Strict schemas: a field that only decryption could give (a "verified" flag) cannot be stored.
const evidenceSchema = z.strictObject({
  ...{ spaceId: uuid, recordId: uuid, authorDeviceId: uuid },
  ...{ epoch: uint, schemaVersion: uint, format: uint, version: uint, devSeq: uint },
  ...{ prevHash: bytes(32), nonce: bytes(24), ciphertext: bytes(), signature: bytes(64) },
});
const cutoff = z.strictObject({ spaceId: z.string(), devSeq: z.number() });
const revocationSchema = z
  .strictObject({
    revocation: z.strictObject({
      ...identity,
      ...{ deviceId: z.string(), reason: z.enum(['retired', 'compromised']) },
      ...{ revokedAt: z.number(), cutoffs: z.array(cutoff) },
    }),
    signature: bytes(64),
  })
  .refine((s) => deviceRevocationCodec.valid(s.revocation));
const admittedBy = bytes(32);
const rotationSchema = z
  .strictObject({
    rotation: z.strictObject({
      ...identity,
      ...{ oldUmkPub: bytes(), newUmkPub: bytes(), newUekPub: bytes() },
    }),
    ...{ oldSig: bytes(64), newSig: bytes(64) },
  })
  .refine((s) => umkRotationCodec.valid(s.rotation));
const kindSchema = z.enum(['personal', 'ledger', 'chat']);
// Public server data only. `discovery` is the canonical text of the fields the caller pins.
const serverSchema = z.strictObject({ serverName, serverKey: bytes(32), discovery: z.string() });
const progress = { attempts: uint, batchId: token.nullable(), done: z.boolean() };
const obligationSchema = z.strictObject({
  ...{ id: token, spaceId: uuid, trigger: token, action: token, observedEpoch: uint },
  ...{ subjectUser: userRef.optional(), chatSpaceId: uuid.optional() },
  ...progress,
  dismissed: z.boolean(), // an ask_admin item the user closed; `done` stays for real completion
});
const patchSchema = z.strictObject({ ...progress, dismissed: z.boolean() }).partial();

export type PinScope = 'own' | 'contact';
export type SpaceKind = z.infer<typeof kindSchema>;
export type ServerPin = z.infer<typeof serverSchema>;
export type Obligation = z.infer<typeof obligationSchema>;
export type ObligationPatch = z.infer<typeof patchSchema>;

// `umkPub` is the key the revocation was admitted under; it is used for nothing else.
export type HeldRevocation = SignedRevocation & { umkPub: Uint8Array };

export interface SignedEvidence {
  evidence: RecordEnvelope[];
  revocations: HeldRevocation[];
  rotations: SignedRotation[];
}

// Trust that outlives a resync and a restart. Callers verify signatures before adding.
// A corrupt stored row must throw, never read as absent.
export interface TrustStore {
  pin(scope: PinScope, pin: Pin): Promise<PinCheck>; // never replaces a held pin
  repin(scope: PinScope, expectedUmkPub: Uint8Array, pin: Pin): Promise<void>;
  getPin(scope: PinScope, user: UserRef): Promise<Pin | undefined>;
  addEvidence(copy: RecordEnvelope): Promise<void>; // re-verify on every load
  addRevocation(signed: SignedRevocation, umkPub: Uint8Array): Promise<void>;
  addRotation(signed: SignedRotation): Promise<void>;
  signed(): Promise<SignedEvidence>; // add-only
  pinSpaceKind(spaceId: string, kind: SpaceKind): Promise<'first_use' | 'match' | 'conflict'>;
  spaceKind(spaceId: string): Promise<SpaceKind | undefined>;
  pinServer(pin: ServerPin): Promise<PinCheck>; // never replaces a held pin
  replaceServerPin(pin: ServerPin): Promise<void>; // after the user confirmed W7
  serverPin(name: string): Promise<ServerPin | undefined>;
  forgetServer(name: string): Promise<void>;
  addObligation(obligation: Obligation): Promise<boolean>; // false: the id is already held
  // Atomic; `change` is synchronous. `done` and `dismissed` never go back.
  updateObligation(id: string, change: (held: Obligation) => ObligationPatch): Promise<Obligation>;
  obligations(): Promise<Obligation[]>;
  wipeUser(): Promise<void>; // keeps server pins
  wipe(): Promise<void>;
}

export class TrustStoreError extends Error {
  override readonly name = 'TrustStoreError';
  constructor(readonly code: 'invalid' | 'pin_mismatch' | 'unknown_obligation' | 'regression') {
    super(`trust store: ${code}`);
  }
}

// The Zod error is dropped on purpose: it can describe the input.
function parseTrust<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new TrustStoreError('invalid');
  return result.data;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const userKey = (scope: PinScope, u: UserRef) => `${scope}:${u.userId}@${u.serverName}`;
const same = (a: Uint8Array, b: Uint8Array) => hex(a) === hex(b);

const emptyUserData = () => ({
  pins: new Map<string, Pin>(),
  evidence: new Map<string, RecordEnvelope>(),
  revocations: new Map<string, HeldRevocation>(),
  rotations: new Map<string, SignedRotation>(),
  kinds: new Map<string, SpaceKind>(),
  obligations: new Map<string, Obligation>(),
});

export class MemoryTrustStore implements TrustStore {
  private user = emptyUserData();
  private readonly servers = new Map<string, ServerPin>();

  async pin(scope: PinScope, pin: Pin): Promise<PinCheck> {
    const next = parseTrust(pinSchema, pin);
    const held = this.user.pins.get(userKey(scope, next));
    if (held === undefined) this.user.pins.set(userKey(scope, next), next);
    return checkPin(held, next);
  }

  async repin(scope: PinScope, expectedUmkPub: Uint8Array, pin: Pin): Promise<void> {
    const next = parseTrust(pinSchema, pin);
    const held = this.user.pins.get(userKey(scope, next));
    if (held === undefined || !same(held.umkPub, expectedUmkPub))
      throw new TrustStoreError('pin_mismatch');
    this.user.pins.set(userKey(scope, next), next);
  }

  async getPin(scope: PinScope, user: UserRef): Promise<Pin | undefined> {
    return structuredClone(this.user.pins.get(userKey(scope, user)));
  }

  async addEvidence(copy: RecordEnvelope): Promise<void> {
    const next = parseTrust(evidenceSchema, copy);
    const { spaceId, recordId, version, authorDeviceId } = next;
    const key = [spaceId, recordId, version, authorDeviceId, hex(next.signature)].join('/');
    this.user.evidence.set(key, next);
  }

  async addRevocation(signed: SignedRevocation, umkPub: Uint8Array): Promise<void> {
    const next = {
      ...parseTrust(revocationSchema, signed),
      umkPub: parseTrust(admittedBy, umkPub),
    };
    const body = hex(deviceRevocationCodec.encode(next.revocation));
    this.user.revocations.set(body + hex(next.signature) + hex(next.umkPub), next);
  }

  async addRotation(signed: SignedRotation): Promise<void> {
    const next = parseTrust(rotationSchema, signed);
    const body = hex(umkRotationCodec.encode(next.rotation));
    this.user.rotations.set(body + hex(next.oldSig) + hex(next.newSig), next);
  }

  async signed(): Promise<SignedEvidence> {
    const { evidence, revocations, rotations } = this.user;
    return structuredClone({
      evidence: [...evidence.values()],
      revocations: [...revocations.values()],
      rotations: [...rotations.values()],
    });
  }

  async pinSpaceKind(spaceId: string, kind: SpaceKind) {
    const [id, next] = [parseTrust(uuid, spaceId), parseTrust(kindSchema, kind)];
    const held = this.user.kinds.get(id);
    if (held !== undefined) return held === next ? 'match' : 'conflict';
    this.user.kinds.set(id, next);
    return 'first_use';
  }

  async spaceKind(spaceId: string): Promise<SpaceKind | undefined> {
    return this.user.kinds.get(spaceId);
  }

  async pinServer(pin: ServerPin): Promise<PinCheck> {
    const next = parseTrust(serverSchema, pin);
    const held = this.servers.get(next.serverName);
    if (held === undefined) {
      this.servers.set(next.serverName, next);
      return 'first_use';
    }
    const match = same(held.serverKey, next.serverKey) && held.discovery === next.discovery;
    return match ? 'match' : 'changed';
  }

  async replaceServerPin(pin: ServerPin): Promise<void> {
    const next = parseTrust(serverSchema, pin);
    this.servers.set(next.serverName, next);
  }

  async serverPin(name: string): Promise<ServerPin | undefined> {
    return structuredClone(this.servers.get(name));
  }

  async forgetServer(name: string): Promise<void> {
    this.servers.delete(name);
  }

  async addObligation(obligation: Obligation): Promise<boolean> {
    const next = parseTrust(obligationSchema, obligation);
    if (this.user.obligations.has(next.id)) return false;
    this.user.obligations.set(next.id, next);
    return true;
  }

  async updateObligation(id: string, change: (held: Obligation) => ObligationPatch) {
    const held = this.user.obligations.get(id);
    if (held === undefined) throw new TrustStoreError('unknown_obligation');
    const patch = parseTrust(patchSchema, change(structuredClone(held)));
    if ((held.done && patch.done === false) || (held.dismissed && patch.dismissed === false))
      throw new TrustStoreError('regression');
    const next = parseTrust(obligationSchema, { ...held, ...patch });
    this.user.obligations.set(id, next);
    return structuredClone(next);
  }

  async obligations(): Promise<Obligation[]> {
    return structuredClone([...this.user.obligations.values()]);
  }

  async wipeUser(): Promise<void> {
    this.user = emptyUserData();
  }

  async wipe(): Promise<void> {
    await this.wipeUser();
    this.servers.clear();
  }
}
