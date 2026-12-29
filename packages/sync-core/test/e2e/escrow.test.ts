import * as C from '@moneta/crypto';
import { ENDPOINTS, KEYS_ENDPOINTS } from '@moneta/protocol';
import { toBase64url, uuidv7 } from '@moneta/schema';
import { expect, it, vi } from 'vitest';
import * as opaque from '../../../crypto/src/opaque.js';
import { generatePepper, sealPepper } from '../../../crypto/src/escrow.js';
import { createEscrowFixture } from '../../src/client/escrow.js';
import { createEmailAuth } from '../../src/client/login.js';
import type { HttpRequest } from '../../src/client/request.js';

const serverName = 'escrow.invalid',
  userId = 'u_fixture',
  apiBase = 'https://escrow.invalid';
const login = { email: 'a@example.org', userId, serverName };
const escrow = { purpose: 'escrow', userId, serverName } as const;
const password = 'login credential',
  secret = 'different credential';
const initial = KEYS_ENDPOINTS.find((e) => e.id === 'keys.firstUpload')!;
const reply = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

it('recovers a pending upload on another device and refuses invalid checks', async () => {
  const fixture = createEscrowFixture();
  const setup = await opaque.createServerSetup();
  const pepper = generatePepper(),
    pairId = uuidv7();
  let published: ReturnType<typeof initial.body.parse> | undefined;
  let loginRecord = '',
    record = '',
    state = '',
    flowId = '';
  let active = false,
    interrupt = true,
    forge = false,
    locked = false;
  const calls: string[] = [];
  async function device(first = false) {
    const keys = new C.MemoryKeyStore();
    const jkt = toBase64url(C.jwkThumbprint(await keys.generateSigningKey()));
    const payload = toBase64url(new TextEncoder().encode(JSON.stringify({ cnf: { jkt } })));
    const session = {
      userId,
      accessToken: `e30.${payload}.sig`,
      refreshToken: 'r',
      provisional: true,
      expiresIn: 600,
    };
    let certified = false;
    async function send({ url, body, method }: HttpRequest) {
      const e = ENDPOINTS.find((e) => method === e.method && url.endsWith(e.path))!;
      calls.push(e.id);
      const input = e.body?.parse(JSON.parse(body ?? '{}')) as Record<string, string>;
      switch (e.id) {
        case 'auth.registerStart':
        case 'keys.escrowRegisterStart': {
          const purpose = e.id === 'auth.registerStart' ? 'login' : 'escrow';
          if (purpose === 'escrow') expect(certified).toBe(true);
          return reply({
            flowId: 'register',
            registrationResponse: await opaque.serverRegistrationResponse({
              setup,
              userId,
              purpose,
              request: input.registrationRequest!,
            }),
          });
        }
        case 'auth.registerFinish':
          loginRecord = input.registrationRecord!;
          return reply({ status: 'registered', session });
        case 'keys.escrowRegisterFinish':
          record = input.registrationRecord!;
          return reply({ pairId });
        case 'auth.loginStart':
        case 'keys.escrowCheckStart': {
          const check = e.id === 'keys.escrowCheckStart';
          if (check) {
            expect(input.pairId).toBe(pairId);
            if (locked)
              return reply(
                { error: { code: 'escrow_locked', message: '', retryable: false } },
                403,
              );
          }
          const step = await opaque.serverStartLogin({
            setup,
            record: check ? record : loginRecord,
            identity: check ? escrow : login,
            request: input.loginRequest!,
          });
          state = step.state;
          flowId = uuidv7();
          return reply({ flowId, loginResponse: step.message });
        }
        case 'auth.loginFinish':
          await opaque.serverFinishLogin({
            state,
            identity: login,
            finishRequest: input.loginFinish!,
          });
          return reply(session);
        case 'keys.escrowCheckFinish': {
          const key = await opaque.serverFinishLogin({
            state,
            identity: escrow,
            finishRequest: input.loginFinish!,
          });
          const sealed = sealPepper(key, pepper, forge ? { ...escrow, userId: 'u_other' } : escrow);
          return reply({
            sealedPepper: toBase64url(sealed),
            status: active ? 'active' : 'pending',
          });
        }
        case 'keys.escrowConfirm':
          expect(certified).toBe(true);
          expect(input).toEqual({ pairId, flowId });
          if (interrupt) throw new Error('offline');
          active = true;
          return reply({});
        case 'keys.ownPublic':
          return reply(
            published ? { ...published, status: 'published', rotations: [] } : { status: 'empty' },
          );
        case 'keys.firstUpload':
          published = initial.body.parse(input);
          certified = true;
          return reply({});
        case 'keys.getBackup':
          return reply({ backupBlob: published!.backupBlob });
        case 'devices.register':
          certified = true;
          return reply({});
        default:
          throw new Error('unexpected request');
      }
    }
    const saveEnrollment = vi.fn(async () => {});
    const options = {
      serverName,
      apiBase,
      keys,
      send,
      saveEnrollment,
      saveSession: async () => {},
    };
    const auth = createEmailAuth(
      {
        ...options,
        capabilities: new Set(),
        registration: {
          enabled: true,
          requiresToken: false,
          requiresEmailVerification: false,
          captcha: { provider: 'none' },
        },
        terms: { required: false, documents: [] },
      },
      options,
    );
    const credentials = { email: login.email, password };
    if (first) {
      const result = await auth.registerEmail(credentials);
      if (result.status !== 'registered') throw new Error('registration failed');
      return { client: await fixture({ ...options, session: result.session }), saveEnrollment };
    }
    return {
      client: await fixture({ ...options, session: await auth.loginEmail(credentials) }),
      saveEnrollment,
    };
  }
  const original = await device(true);
  const ceremony = await original.client.begin(password, true);
  await expect(
    ceremony.confirm(
      ceremony.indexes.map((i) => ceremony.words.split(' ')[i]),
      secret,
    ),
  ).rejects.toMatchObject({ failure: 'transport', endpointId: 'keys.escrowConfirm' });
  expect(active).toBe(false);
  interrupt = false;
  const blank = await device();
  await expect(blank.client.restore(password)).rejects.toThrow('login failed');
  locked = true;
  await expect(blank.client.restore(secret)).rejects.toMatchObject({
    details: { code: 'escrow_locked' },
  });
  locked = false;
  forge = true;
  await expect(blank.client.restore(secret)).rejects.toThrow(C.EscrowError);
  expect(calls).not.toContain('keys.getBackup');
  expect(blank.saveEnrollment).not.toHaveBeenCalled();
  forge = false;
  const restored = await blank.client.restore(secret);
  expect(toBase64url(restored.keys.umk.publicKey)).toBe(published!.umkPub);
  expect(restored.certificate.object.deviceId).not.toBe(published!.certificate.object.deviceId);
  expect(active).toBe(true);
  expect(calls.slice(-2)).toEqual(['devices.register', 'keys.escrowConfirm']);
  const another = await device();
  expect((await another.client.restore(secret)).keys).toEqual(restored.keys);
  expect(calls.at(-1)).toBe('devices.register');
}, 20000);
