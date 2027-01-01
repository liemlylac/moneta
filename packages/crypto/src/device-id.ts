import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { lp, text } from './encoding.js';
import { deviceCertCodec, IdentityError, type DeviceCert, type UserRef } from './identity.js';

// Match the certificate schema's host labels and optional non-default port.
function canonicalServer(name: string): boolean {
  if (typeof name !== 'string' || name.length > 255) return false;
  const [host, port, extra] = name.split(':');
  return (
    extra === undefined &&
    (port === undefined ||
      (/^[1-9][0-9]{0,4}$/.test(port) && port !== '443' && Number(port) <= 65535)) &&
    !!host &&
    host.split('.').every((label) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  );
}

export function deriveDeviceId({ serverName, userId }: UserRef, dskPub: Uint8Array): string {
  if (
    !canonicalServer(serverName) ||
    typeof userId !== 'string' ||
    !/^u_[a-z2-7]+$/.test(userId) ||
    !(dskPub instanceof Uint8Array) ||
    dskPub.length !== 65 ||
    dskPub[0] !== 4 ||
    !p256.utils.isValidPublicKey(dskPub)
  )
    throw new IdentityError('malformed device identity');

  const bytes = sha256(
    lp(text('moneta:device-id:v1'), text(serverName), text(userId), dskPub),
  ).subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytesToHex(bytes);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

export function deviceIdMatches(cert: DeviceCert): boolean {
  try {
    return deviceCertCodec.valid(cert) && cert.deviceId === deriveDeviceId(cert, cert.dskPub);
  } catch {
    return false;
  }
}
