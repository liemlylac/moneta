import type { SecurityLevel } from '@moneta/crypto';
import { describe, expect, it } from 'vitest';
import { deviceLabel } from './device-label.js';

const names: [SecurityLevel, string][] = [
  ['strongbox', 'StrongBox'],
  ['secure-enclave', 'Secure Enclave'],
  ['tee', 'TEE'],
  ['os-keychain', 'OS keychain'],
  ['software', 'Software'],
];

describe('deviceLabel', () => {
  it.each(names)('labels %s on another and on the current device', (level, name) => {
    expect(deviceLabel(level, false)).toEqual({ level: name });
    expect(deviceLabel(level, true)).toEqual({ level: name, current: 'This device' });
  });

  it('states the script limitation for a web browser only', () => {
    expect(deviceLabel('software', false, 'web').limitation).toBe(
      'Script in the same origin (XSS, a malicious build) can still use the keys while the tab is open.',
    );
    // A simulator is software too, but it is not a web page.
    expect(deviceLabel('software', true)).not.toHaveProperty('limitation');
  });

  it.each(names.filter(([level]) => level !== 'software'))('adds no limitation to %s', (level) => {
    expect(deviceLabel(level, false, 'web')).not.toHaveProperty('limitation');
  });

  it.each(['hardware', 'toString'])('rejects the unknown level %s', (level) => {
    // @ts-expect-error an unknown level must not compile
    expect(() => deviceLabel(level, false)).toThrow('unknown security level');
  });
});
