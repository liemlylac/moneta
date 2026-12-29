import { lp } from './encoding.js';
import {
  deviceCertCodec,
  signObject,
  verifyObject,
  type DeviceCert,
  type Pin,
} from './identity.js';
import { deviceRevocationCodec, type DeviceRevocation, type SignedCert } from './revocation.js';

export type DeviceHistory = { cert: DeviceCert; revocation: DeviceRevocation };
export type SignedHistory = SignedCert & { historyRevocation: DeviceRevocation };

export const deviceHistoryCodec = {
  label: 'moneta:device-history:v2',
  valid(value: Partial<DeviceHistory> | null | undefined): boolean {
    const c = value?.cert;
    const r = value?.revocation;
    return (
      c?.dskPub instanceof Uint8Array &&
      Array.isArray(r?.cutoffs) &&
      r.cutoffs.every((entry: { spaceId: unknown } | null) => typeof entry?.spaceId === 'string') &&
      typeof c.serverName === 'string' &&
      typeof c.userId === 'string' &&
      typeof c.deviceId === 'string' &&
      c.userId === r.userId &&
      c.serverName === r.serverName &&
      c.deviceId === r.deviceId &&
      deviceCertCodec.valid(c) &&
      deviceRevocationCodec.valid(r)
    );
  },
  encode: ({ cert, revocation }: DeviceHistory) =>
    lp(deviceCertCodec.encode(cert), deviceRevocationCodec.encode(revocation)),
} as const;

export function signDeviceHistory(value: DeviceHistory, secret: Uint8Array): SignedHistory {
  return {
    cert: value.cert,
    historyRevocation: value.revocation,
    certSig: signObject(deviceHistoryCodec, value, secret),
  };
}

type ExpectedDevice = Pin & { deviceId: string };
const matches = (cert: DeviceCert, expected: ExpectedDevice) =>
  cert.deviceId === expected.deviceId &&
  cert.userId === expected.userId &&
  cert.serverName === expected.serverName;

export function verifyDeviceHistory(proof: SignedHistory, expected: ExpectedDevice): boolean {
  const value = { cert: proof.cert, revocation: proof.historyRevocation };
  return (
    proof.certSig instanceof Uint8Array &&
    verifyObject(deviceHistoryCodec, value, proof.certSig, expected.umkPub).ok &&
    matches(value.cert, expected)
  );
}

// Certificate step for activation, DPoP, inbox and ephemeral senders. Live revocation
// checks still belong to the caller. Stripping the limits leaves the wrong signature domain.
export function verifyLiveDeviceCert(proof: SignedCert, expected: ExpectedDevice): boolean {
  return (
    !('historyRevocation' in proof) &&
    proof.certSig instanceof Uint8Array &&
    matches(proof.cert, expected) &&
    verifyObject(deviceCertCodec, proof.cert, proof.certSig, expected.umkPub).ok
  );
}
