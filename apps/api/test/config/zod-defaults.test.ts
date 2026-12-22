import { describe, expect, it } from 'vitest';
import { instanceSchema } from '../../src/config/sections/instance.js';
import { outboundSchema } from '../../src/config/sections/outbound.js';
import { corsSchema } from '../../src/config/sections/tasks.js';
import { ipAddress } from '../../src/config/units.js';

describe('an omitted section gets the defaults of its keys', () => {
  it('instance', () => {
    expect(instanceSchema.parse(undefined)).toMatchObject({
      name: 'main',
      heartbeat_interval: 10_000,
      listen: { port: 8080, bind: ['0.0.0.0'] },
    });
  });

  it('outbound', () => {
    expect(outboundSchema.parse(undefined).pusher).toEqual({
      allow: [],
      allow_private_networks: [],
      timeout: 10_000,
    });
  });

  it('cors', () => {
    expect(corsSchema.parse(undefined)).toEqual({ allowed_origins: [] });
  });
});

describe('ipAddress', () => {
  it.each(['0.0.0.0', '::1', 'fe80::1%eth0'])('accepts %s', (text) => {
    expect(ipAddress().parse(text)).toBe(text);
  });

  it.each(['', 'localhost', '01.2.3.4', '10.0.0.0/8'])('rejects %j', (text) => {
    expect(ipAddress().safeParse(text).success).toBe(false);
  });
});
