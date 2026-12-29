import { hkdf as nobleHkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { lp, text } from './encoding.js';

export const LABELS = [
  'moneta:backup-blob:v2',
  'moneta:backup:v2',
  'moneta:cross-sign:v2',
  'moneta:device-cert:v2',
  'moneta:device-history:v2',
  'moneta:device-link-msg:v2',
  'moneta:device-link:v2',
  'moneta:device-revoke:v2',
  'moneta:ephemeral:v2',
  'moneta:escrow-blob:v2',
  'moneta:escrow-pepper:v2',
  'moneta:escrow:v2',
  'moneta:file-key:v2',
  'moneta:handle:v2',
  'moneta:key-share:v2',
  'moneta:keyring-public:v2',
  'moneta:opening-balance:v2',
  'moneta:pickle:v2',
  'moneta:record:v2',
  'moneta:sas-commit:v2',
  'moneta:sas:v2',
  'moneta:space-key:v2',
  'moneta:uek:v2',
  'moneta:umk-fp:v2',
  'moneta:umk-rotate:v2',
] as const;

export type Label = (typeof LABELS)[number];

export type HkdfLabel = Extract<
  Label,
  | 'moneta:backup:v2'
  | 'moneta:escrow:v2'
  | 'moneta:escrow-pepper:v2'
  | 'moneta:keyring-public:v2'
  | 'moneta:device-link:v2'
  | 'moneta:sas:v2'
>;

export function label(name: Label): Uint8Array {
  return text(name);
}

export interface HkdfOptions {
  length?: number;
  salt?: Uint8Array;
  context?: Uint8Array[];
}

export function hkdf(ikm: Uint8Array, name: HkdfLabel, options: HkdfOptions = {}): Uint8Array {
  const { length = 32, salt, context } = options;
  const info = context === undefined ? label(name) : lp(label(name), ...context);
  return nobleHkdf(sha256, ikm, salt, info, length);
}
