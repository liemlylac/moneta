import { deviceCertCodec, deviceIdMatches, verifyObject } from '@moneta/crypto';
import { DeviceCert } from '@moneta/schema';
import { z } from 'zod';
import type { AdmittedCert, DirectoryContext } from '../sync/directory.js';
import { TrustStoreError } from './trust-store.js';

export interface CertificateStore {
  read(): Promise<readonly AdmittedCert[]>;
  // Only mergeDirectory admits new certificates. Append the entire batch or none.
  save(batch: readonly AdmittedCert[]): Promise<void>;
}

export type LookupContext = Omit<DirectoryContext, 'heldCerts'> & {
  certificates: CertificateStore;
};

const bytes = (length: number) =>
  z
    .instanceof(Uint8Array)
    .refine((b) => b.length === length)
    .transform((b): Uint8Array => new Uint8Array(b));
const entry = z.strictObject({
  cert: DeviceCert.extend({ dskPub: bytes(65) }).strict(),
  certSig: bytes(64),
  umkPub: bytes(32),
});

const equal = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export function checkCertificates(batch: unknown, staged = new Map<string, AdmittedCert>()) {
  const parsed = z.array(entry).safeParse(batch);
  if (!parsed.success) throw new TrustStoreError('invalid');
  for (const item of parsed.data) {
    const { cert, certSig, umkPub } = item;
    if (!deviceIdMatches(cert) || !verifyObject(deviceCertCodec, cert, certSig, umkPub).ok)
      throw new TrustStoreError('invalid');
    const held = staged.get(cert.deviceId);
    if (!held) staged.set(cert.deviceId, item);
    else if (
      !equal(held.umkPub, umkPub) ||
      !equal(held.certSig, certSig) ||
      !equal(deviceCertCodec.encode(held.cert), deviceCertCodec.encode(cert))
    )
      throw new TrustStoreError('invalid');
  }
  return staged;
}

export async function readCertificates(store: CertificateStore) {
  return [...checkCertificates(await store.read()).values()];
}

export class MemoryCertificateStore implements CertificateStore {
  private held = new Map<string, AdmittedCert>();

  async read() {
    return [...checkCertificates([...this.held.values()]).values()];
  }

  async save(batch: readonly AdmittedCert[]) {
    this.held = checkCertificates(batch, new Map(this.held));
  }
}
