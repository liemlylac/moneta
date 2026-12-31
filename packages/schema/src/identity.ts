import { z } from 'zod';
import { base64urlBytes, fromBase64url } from './encoding.js';
import { ServerName, UserId } from './payload.js';
import { Username } from './username.js';

const UuidV7 = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const DeviceId = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[78][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const Uint = z.number().int().nonnegative();
const PublicKey = base64urlBytes(32);
const Signature = base64urlBytes(64);
const CanonicalServerName = ServerName.refine((name) => {
  const [host, port] = name.split(':');
  if (port !== undefined && (port.startsWith('0') || port === '443' || Number(port) > 65535))
    return false;
  return host?.split('.').every((label) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
});
const Identity = z.object({ userId: UserId, serverName: CanonicalServerName }).strict();

export const DeviceCert = Identity.extend({
  deviceId: DeviceId,
  dskPub: base64urlBytes(65).refine((value) => fromBase64url(value)?.[0] === 4),
  securityLevel: z.enum(['strongbox', 'secure-enclave', 'tee', 'os-keychain', 'software']),
  createdAt: Uint,
});

export const UekBinding = Identity.extend({ uekPub: PublicKey });
export const CrossSign = Identity.extend({ umkPub: PublicKey });
export const HandleClaim = Identity.extend({
  username: z.string().refine((value) => Username.safeParse(value).data === value),
  issuedAt: Uint,
});

const Cutoff = z.object({ spaceId: UuidV7, devSeq: Uint }).strict();
export const DeviceRevocation = Identity.extend({
  deviceId: DeviceId,
  reason: z.enum(['retired', 'compromised']),
  revokedAt: Uint,
  cutoffs: z
    .array(Cutoff)
    .refine(
      (items) => new Set(items.map((c) => c.spaceId)).size === items.length,
      'duplicate cutoff spaceId',
    ),
});

const DeviceHistory = z
  .strictObject({ cert: DeviceCert, revocation: DeviceRevocation })
  .refine(
    ({ cert: c, revocation: r }) =>
      c.userId === r.userId && c.serverName === r.serverName && c.deviceId === r.deviceId,
    'history certificate and revocation must name the same device',
  );

export const UmkRotation = Identity.extend({
  oldUmkPub: PublicKey,
  newUmkPub: PublicKey,
  newUekPub: PublicKey,
}).refine((r) => r.oldUmkPub !== r.newUmkPub, 'rotation requires a new UMK');

const signed = <T extends z.ZodType>(object: T) =>
  z.object({ object, signature: Signature }).strict();

export const SignedDeviceCert = signed(DeviceCert);
export const SignedUekBinding = signed(UekBinding);
export const SignedCrossSign = signed(CrossSign);
export const SignedHandleClaim = signed(HandleClaim);
export const SignedDeviceRevocation = signed(DeviceRevocation);
export const SignedDeviceHistory = signed(DeviceHistory);
export const SignedUmkRotation = z
  .object({
    object: UmkRotation,
    signatures: z.object({ old: Signature, new: Signature }).strict(),
  })
  .strict();

export const CrossSignPayload = SignedCrossSign.extend({ kind: z.literal('cross_sign') });
export const DeviceRevocationPayload = SignedDeviceRevocation.extend({
  kind: z.literal('device_revocation'),
});
export const UmkRotationPayload = SignedUmkRotation.extend({ kind: z.literal('umk_rotation') });

function storedBlob(length: number) {
  return z.string().superRefine((value, ctx) => {
    const bytes = fromBase64url(value);
    if (bytes?.[0] !== undefined && bytes[0] !== 2) {
      ctx.addIssue({ code: 'custom', message: 'unsupported version' });
    } else if (bytes?.length !== length) {
      ctx.addIssue({
        code: 'custom',
        message: `expected canonical base64url of ${String(length)} bytes`,
      });
    }
  });
}

export const BackupBlob = storedBlob(113);
export const EscrowCloudValue = z
  .object({
    v: z
      .number()
      .int()
      .pipe(z.literal(2, { error: 'unsupported version' })),
    saltE: base64urlBytes(16),
    escrowBlob: storedBlob(57),
  })
  .strict();

export type DeviceCert = z.infer<typeof DeviceCert>;
export type UekBinding = z.infer<typeof UekBinding>;
export type CrossSign = z.infer<typeof CrossSign>;
export type HandleClaim = z.infer<typeof HandleClaim>;
export type DeviceRevocation = z.infer<typeof DeviceRevocation>;
export type UmkRotation = z.infer<typeof UmkRotation>;
export type SignedDeviceCert = z.infer<typeof SignedDeviceCert>;
export type SignedUekBinding = z.infer<typeof SignedUekBinding>;
export type SignedCrossSign = z.infer<typeof SignedCrossSign>;
export type SignedHandleClaim = z.infer<typeof SignedHandleClaim>;
export type SignedDeviceHistory = z.infer<typeof SignedDeviceHistory>;
export type SignedDeviceRevocation = z.infer<typeof SignedDeviceRevocation>;
export type SignedUmkRotation = z.infer<typeof SignedUmkRotation>;
export type CrossSignPayload = z.infer<typeof CrossSignPayload>;
export type DeviceRevocationPayload = z.infer<typeof DeviceRevocationPayload>;
export type UmkRotationPayload = z.infer<typeof UmkRotationPayload>;
export type BackupBlob = z.infer<typeof BackupBlob>;
export type EscrowCloudValue = z.infer<typeof EscrowCloudValue>;
