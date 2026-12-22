import * as C from '@moneta/crypto';
import { describe, expect, it } from 'vitest';
import { createHostileApi } from '../support/hostile-api.js';
import { createSpaceFixture } from '../support/hostile-api-fixtures.js';

describe('e2e: a lying API in front of real verification', () => {
  it('rejects the one tampered response and verifies the next honest one', async () => {
    const { alice, spaceId, transition, row } = await createSpaceFixture();
    const api = createHostileApi(
      () => Promise.resolve(row),
      [
        {
          operation: 'pull',
          actor: 'bob',
          call: 2,
          mutate: (response) => {
            (response as C.RecordEnvelope).ciphertext[0]! ^= 1;
            return response;
          },
        },
      ],
    );
    const sealed = transition.records.at(-1)!;
    const keyring = C.verifyRecord(sealed, {
      ...alice,
      canWrite: () => true,
      keys: [C.kPub(spaceId)],
    });
    expect(keyring.status).toBe('verified');

    const pull = async () => {
      const served = await api.request({
        operation: 'pull',
        actor: 'bob',
        input: {},
      });
      const record = served as C.RecordEnvelope;
      try {
        C.verifyRecord(record, { ...alice, canWrite: () => true, keys: [transition.ek] });
        api.write({ spaceId, recordId: record.recordId, version: record.version });
      } catch (error) {
        if (!(error instanceof C.RecordError)) throw error;
        api.warn({ id: 'W3', spaceId, recordId: record.recordId });
      }
    };
    for (let i = 0; i < 3; i++) await pull();

    expect(api.writes()).toHaveLength(2);
    expect(api.warnings()).toEqual([{ id: 'W3', spaceId, recordId: row.recordId }]);
  });
});
