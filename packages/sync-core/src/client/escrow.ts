import * as C from '@moneta/crypto';
import { KEYS_ENDPOINTS } from '@moneta/protocol';
import { fromBase64url } from '@moneta/schema';
import { z } from 'zod';
import { createRecoveryClient, type RecoveryOptions } from './recovery.js';

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('invalid escrow contract');
  return value;
}

const start = required(KEYS_ENDPOINTS.find((e) => e.id === 'keys.escrowRegisterStart'));
const finish = required(KEYS_ENDPOINTS.find((e) => e.id === 'keys.escrowRegisterFinish'));
const checkStart = required(KEYS_ENDPOINTS.find((e) => e.id === 'keys.escrowCheckStart'));
const checkFinish = required(KEYS_ENDPOINTS.find((e) => e.id === 'keys.escrowCheckFinish'));
const confirm = required(KEYS_ENDPOINTS.find((e) => e.id === 'keys.escrowConfirm'));
const bytes = (size: number) => z.instanceof(Uint8Array).refine((b) => b.length === size);
const Cloud = finish.response
  .extend({ v: z.literal(2), saltE: bytes(16), escrowBlob: bytes(57) })
  .strict();
const identity = { purpose: 'escrow', userId: 'u_fixture', serverName: 'escrow.invalid' } as const;
const passwordInput = z.string().min(1);

// One synthetic account per harness. No platform adapter or persistence hook.
export function createEscrowFixture() {
  let cloud: z.infer<typeof Cloud> | undefined;
  return async (options: RecoveryOptions) => {
    if (
      options.serverName !== identity.serverName ||
      options.apiBase !== 'https://escrow.invalid' ||
      options.session.userId !== identity.userId ||
      !(options.keys instanceof C.MemoryKeyStore)
    )
      throw new Error('test account required');
    const recovery = await createRecoveryClient(options);
    const { api } = recovery;

    async function check<T>(
      pairId: string,
      password: string,
      use: (pepper: Uint8Array) => Promise<T>,
    ) {
      const step = await C.clientStartLogin(password);
      const { flowId, loginResponse } = await api.call(checkStart, {
        body: { pairId, loginRequest: step.message },
      });
      const { finishRequest, sessionKey } = await C.clientFinishLogin({
        password,
        state: step.state,
        response: loginResponse,
        identity,
      });
      try {
        const { sealedPepper, status } = await api.call(checkFinish, {
          body: { flowId, loginFinish: finishRequest },
        });
        const pepper = C.openSealedPepper(
          sessionKey,
          required(fromBase64url(sealedPepper)),
          identity,
        );
        try {
          const result = await use(pepper);
          if (status === 'pending') await api.call(confirm, { body: { pairId, flowId } });
          return result;
        } finally {
          pepper.fill(0);
        }
      } finally {
        sessionKey.fill(0);
      }
    }

    async function begin(loginPassword: string, createApproved: boolean) {
      passwordInput.parse(loginPassword);
      const ceremony = await recovery.begin({
        cloudValuePresent: cloud !== undefined,
        createApproved,
      });
      return {
        ...ceremony,
        async confirm(answers: unknown, password: string) {
          C.checkEscrowPassword(passwordInput.parse(password), loginPassword);
          const { entropy, ...enrollment } = await ceremony.confirm(answers);
          try {
            const step = await C.clientStartRegistration(password);
            const { flowId, registrationResponse } = await api.call(start, {
              body: { registrationRequest: step.message },
            });
            const registrationRecord = await C.clientFinishRegistration({
              password,
              state: step.state,
              response: registrationResponse,
              identity,
            });
            const { pairId } = await api.call(finish, { body: { flowId, registrationRecord } });
            await check(pairId, password, async (pepper) => {
              const { record } = await C.createEscrow(password, entropy, identity, pepper);
              cloud = Cloud.parse({ ...record, pairId });
            });
            return enrollment;
          } finally {
            entropy.fill(0);
          }
        },
      };
    }

    async function restore(password: string) {
      if (!cloud) throw new Error('escrow unavailable');
      const record = Cloud.parse(cloud);
      return check(record.pairId, passwordInput.parse(password), async (pepper) => {
        const entropy = await C.restoreEscrow(password, pepper, record, identity);
        try {
          return await recovery.restore(entropy);
        } finally {
          entropy.fill(0);
        }
      });
    }
    return { begin, restore };
  };
}
