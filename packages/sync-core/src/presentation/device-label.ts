import type { SecurityLevel } from '@moneta/crypto';

const LEVEL_NAMES: Record<SecurityLevel, string> = {
  strongbox: 'StrongBox',
  'secure-enclave': 'Secure Enclave',
  tee: 'TEE',
  'os-keychain': 'OS keychain',
  software: 'Software',
};

const WEB_LIMITATION =
  'Script in the same origin (XSS, a malicious build) can still use the keys while the tab is open.';

export interface DeviceLabel {
  readonly level: string;
  readonly current?: string;
  readonly limitation?: string;
}

export function deviceLabel(level: SecurityLevel, current: boolean, platform?: 'web'): DeviceLabel {
  if (!Object.hasOwn(LEVEL_NAMES, level)) throw new Error('unknown security level');
  return {
    level: LEVEL_NAMES[level],
    ...(current && { current: 'This device' }),
    ...(level === 'software' && platform === 'web' && { limitation: WEB_LIMITATION }),
  };
}
