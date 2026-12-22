export * from './payload.js';
export * from './envelope.js';
export * from './migrate.js';
export * from './uuid.js';
export * from './username.js';
export * from './encoding.js';
export * from './record.js';
export * from './keyring.js';
export * from './identity.js';

import { z } from 'zod';
import * as I from './identity.js';
import { KeyringPayload } from './keyring.js';
import * as P from './payload.js';
import { CheckpointPayload } from './record.js';

// Lives here: payload.ts is imported by identity.ts and keyring.ts, so it cannot import them.
export const RecordPayload = z.union([
  P.TransactionPayload,
  P.CategoryPayload,
  P.WalletMetaPayload,
  P.BudgetPayload,
  P.OpeningSnapshotPayload,
  P.BalanceAdjustmentPayload,
  P.LinkedChatPayload,
  P.MessagePayload,
  P.ContactPayload,
  I.CrossSignPayload,
  I.DeviceRevocationPayload,
  I.UmkRotationPayload,
  CheckpointPayload,
  KeyringPayload,
]);
export type RecordPayload = z.infer<typeof RecordPayload>;

export const RECORD_KINDS = [
  ...(['transaction', 'category', 'wallet_meta', 'budget'] as const),
  ...(['opening_snapshot', 'balance_adjustment', 'linked_chat', 'message', 'contact'] as const),
  ...(['cross_sign', 'device_revocation', 'umk_rotation', 'checkpoint'] as const),
  ...(['membership', 'key_share', 'member_list', 'epoch'] as const),
] satisfies RecordPayload['kind'][];
