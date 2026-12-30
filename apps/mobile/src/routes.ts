import type { ScreenId } from '@moneta/sync-core';

export function devRoutes(): readonly (readonly [ScreenId, string])[] {
  if (__DEV__) {
    return [
      ['server', 'Server entry'],
      ['signup', 'Register'],
      ['login', 'Login / SSO'],
      ['recoveryDisplay', 'Recovery key'],
      ['recoveryConfirm', 'Confirm recovery key'],
      ['escrow', 'Escrow password'],
      ['restore', 'Restore'],
      ['linkShow', 'QR device link'],
      ['linkScan', 'Scan device link'],
      ['sas', 'SAS'],
      ['wallets', 'Wallet list'],
      ['transaction', 'Add transaction'],
      ['invite', 'Invite'],
      ['devices', 'Devices'],
      ['revoke', 'Revoke device'],
    ];
  }
  return [];
}
