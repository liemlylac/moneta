import {
  deriveBackupKey,
  deriveDeviceId,
  deviceIdMatches,
  deviceCertCodec,
  generateRecoveryKey,
  generateUserKeys,
  openBackup,
  publicKeyFromJwk,
  recoveryConfirmationIndexes,
  recoveryEntropy,
  sealBackup,
  signObject,
  uekBindingCodec,
  verifyObject,
  encodeUserSecrets,
  decodeUserSecrets,
  type UserKeys,
  type UserRef,
} from '@moneta/crypto';
import { DEVICES_ENDPOINTS, KEYS_ENDPOINTS, OwnPublicKeys, Session } from '@moneta/protocol';
import { DeviceCert, fromBase64url, SignedDeviceCert, toBase64url } from '@moneta/schema';
import { z } from 'zod';
import { createRequestClient, type RequestClientOptions } from './request.js';

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('invalid recovery contract');
  return value;
}

const initial = required(KEYS_ENDPOINTS.find((e) => e.id === 'keys.firstUpload'));
const register = required(DEVICES_ENDPOINTS.find((e) => e.id === 'devices.register'));
const publicKeys = required(KEYS_ENDPOINTS.find((e) => e.id === 'keys.ownPublic'));
const backup = required(KEYS_ENDPOINTS.find((e) => e.id === 'keys.getBackup'));
const Owner = DeviceCert.pick({ userId: true, serverName: true });
const KeyBytes = z.instanceof(Uint8Array).refine((value) => value.length === 32);
const Pair = z.object({ secretKey: KeyBytes, publicKey: KeyBytes });
const Secrets = z.object({ umk: Pair, uek: Pair });
const Pending = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('initial'), body: initial.body, wrapped: z.instanceof(Uint8Array) }),
  z.object({ kind: z.literal('restore'), body: register.body, wrapped: z.instanceof(Uint8Array) }),
]);

type Pending = z.infer<typeof Pending>;

export interface RecoveryOptions extends Omit<RequestClientOptions, 'session'> {
  session: Session;
  serverName: string;
  saveEnrollment: (pending: Pending) => Promise<void>;
}

function verifyBinding(owner: UserRef, keys: UserKeys, answer: OwnPublicKeys): void {
  if (answer.status !== 'published') throw new Error('account keys missing');
  const { object, signature } = answer.uekBinding;
  if (
    answer.umkPub !== toBase64url(keys.umk.publicKey) ||
    object.uekPub !== toBase64url(keys.uek.publicKey) ||
    object.userId !== owner.userId ||
    object.serverName !== owner.serverName ||
    !verifyObject(
      uekBindingCodec,
      { ...object, uekPub: keys.uek.publicKey },
      required(fromBase64url(signature)),
      keys.umk.publicKey,
    ).ok
  )
    throw new Error('account keys mismatch');
}

export async function createRecoveryClient(options: RecoveryOptions) {
  const { session: suppliedSession, ...requestOptions } = options;
  const session = Session.parse(suppliedSession);
  const owner = Owner.parse({ userId: session.userId, serverName: options.serverName });
  const api = createRequestClient(requestOptions);
  await api.adoptSession(session);
  const store = options.keys;
  const ownPublic = () => api.call(publicKeys);
  const requireProvisional = () => {
    if (!session.provisional) throw new Error('provisional session required');
  };

  async function wrapSecrets(keys: UserKeys) {
    const bytes = encodeUserSecrets(keys);
    try {
      return await store.wrap(bytes);
    } finally {
      bytes.fill(0);
    }
  }

  async function certificate(keys: UserKeys) {
    const dskPub = publicKeyFromJwk(await store.publicKey());
    const object = {
      ...owner,
      deviceId: deriveDeviceId(owner, dskPub),
      dskPub,
      securityLevel: store.securityLevel(),
      createdAt: (options.now ?? Date.now)(),
    };
    return {
      object: DeviceCert.parse({ ...object, dskPub: toBase64url(object.dskPub) }),
      signature: toBase64url(signObject(deviceCertCodec, object, keys.umk.secretKey)),
    };
  }

  let enrollmentBody: string | undefined;
  let publishing = false;
  async function commit(pending: Pending) {
    const body = JSON.stringify(pending.body);
    if (publishing || (enrollmentBody !== undefined && enrollmentBody !== body))
      throw new Error('enrollment already prepared');
    enrollmentBody = body;
    publishing = true;
    try {
      await options.saveEnrollment(pending);
      await api.call(pending.kind === 'initial' ? initial : register, { body: pending.body });
    } finally {
      publishing = false;
    }
  }

  async function begin(input: { cloudValuePresent: boolean; createApproved: boolean }) {
    requireProvisional();
    const { cloudValuePresent, createApproved } = z
      .object({
        cloudValuePresent: z.boolean(),
        createApproved: z.boolean(),
      })
      .parse(input);
    if ((await ownPublic()).status !== 'empty' || cloudValuePresent || !createApproved)
      throw new Error('new identity refused');
    let words = generateRecoveryKey().split(' ');
    const indexes = recoveryConfirmationIndexes(words.length);
    return {
      words: words.join(' '),
      indexes: [...indexes],
      async confirm(answers: unknown) {
        const [first, second] = z.tuple([z.string(), z.string()]).parse(answers);
        if (!words.length || first !== words[indexes[0]] || second !== words[indexes[1]])
          throw new Error('recovery confirmation failed');
        const entropy = recoveryEntropy(words.join(' '));
        words = [];
        const keys = generateUserKeys();
        const backupKey = deriveBackupKey(entropy);
        try {
          const binding = { ...owner, uekPub: keys.uek.publicKey };
          const body = {
            umkPub: toBase64url(keys.umk.publicKey),
            uekBinding: {
              object: { ...binding, uekPub: toBase64url(binding.uekPub) },
              signature: toBase64url(signObject(uekBindingCodec, binding, keys.umk.secretKey)),
            },
            backupBlob: toBase64url(sealBackup(backupKey, keys, owner)),
            certificate: await certificate(keys),
          };
          await commit(
            Pending.parse({
              kind: 'initial',
              body,
              wrapped: await wrapSecrets(keys),
            }),
          );
          return { keys, certificate: body.certificate, entropy };
        } finally {
          backupKey.fill(0);
        }
      },
    };
  }

  async function restore(input: unknown) {
    requireProvisional();
    const value = z
      .union([z.string(), z.instanceof(Uint8Array).refine((b) => b.length === 16)])
      .parse(input);
    const entropy = typeof value === 'string' ? recoveryEntropy(value) : value.slice();
    const backupKey = deriveBackupKey(entropy);
    entropy.fill(0);
    let keys: UserKeys;
    try {
      const { backupBlob: blob } = await api.call(backup);
      keys = Secrets.parse(openBackup(backupKey, required(fromBase64url(blob)), owner));
    } finally {
      backupKey.fill(0);
    }
    verifyBinding(owner, keys, await ownPublic());
    const body = { certificate: await certificate(keys) };
    await commit(Pending.parse({ kind: 'restore', body, wrapped: await wrapSecrets(keys) }));
    return { keys, certificate: body.certificate };
  }

  async function resume(value: unknown) {
    const pending = Pending.parse(value);
    const plain = await store.unwrap(pending.wrapped);
    let keys: UserKeys;
    try {
      keys = Secrets.parse(decodeUserSecrets(plain));
    } finally {
      plain.fill(0);
    }
    const cert = SignedDeviceCert.parse(pending.body.certificate);
    const object = { ...cert.object, dskPub: required(fromBase64url(cert.object.dskPub)) };
    if (
      !deviceIdMatches(object) ||
      object.userId !== owner.userId ||
      object.serverName !== owner.serverName ||
      cert.object.dskPub !== toBase64url(publicKeyFromJwk(await store.publicKey())) ||
      !verifyObject(
        deviceCertCodec,
        object,
        required(fromBase64url(cert.signature)),
        keys.umk.publicKey,
      ).ok
    )
      throw new Error('stored certificate mismatch');
    const answer = await ownPublic();
    if (pending.kind === 'restore' || answer.status === 'published')
      verifyBinding(owner, keys, answer);
    if (pending.kind === 'initial')
      verifyBinding(
        owner,
        keys,
        OwnPublicKeys.parse({ ...pending.body, status: 'published', rotations: [] }),
      );
    await commit(pending);
    return { keys, certificate: cert };
  }

  return { api, begin, restore, resume };
}
