import { readFileSync } from 'node:fs';
import * as C from '@moneta/crypto';
import { RecordInner } from '@moneta/schema';
import { describe, expect, it, vi } from 'vitest';
import { createHostileApi, type ApiRequest, type Rule } from './support/hostile-api.js';
import { ATTACKS, createActor, createSpaceFixture } from './support/hostile-api-fixtures.js';

const pull: ApiRequest = { operation: 'pull', actor: 'bob', input: { since: 0 } };
const honest = () => Promise.resolve({ bytes: new Uint8Array([1, 2]) });
const ID = '01890a5d-ac96-774b-bcce-b302099a0001';
const flip: Rule['mutate'] = (response) => {
  (response as { bytes: Uint8Array }).bytes[0] = 9;
  return response;
};

describe('createHostileApi', () => {
  it('mutates one call of one operation and actor, then answers honestly again', async () => {
    const api = createHostileApi(honest, [{ ...pull, call: 2, mutate: flip }]);
    const first = async (request: ApiRequest) =>
      ((await api.request(request)) as { bytes: Uint8Array }).bytes[0];

    expect(await first(pull)).toBe(1);
    expect(await first({ ...pull, actor: 'alice' })).toBe(1);
    expect(await first({ ...pull, operation: 'push' })).toBe(1);
    expect(await first(pull)).toBe(9);
    expect(await first(pull)).toBe(1);
    expect([api.calls('pull', 'bob'), api.calls('members', 'bob')]).toEqual([3, 0]);
  });

  it('keeps baselines and the request out of reach and replays them identically', async () => {
    const source = { bytes: new Uint8Array([1, 2]) };
    const input = { since: 0 };
    const peer = vi.fn((request: ApiRequest) => {
      (request.input as typeof input).since = 7;
      return Promise.resolve(source);
    });
    const replay: Rule['mutate'] = (_, baseline) => {
      flip(baseline(1), baseline);
      return baseline(1);
    };
    const later: Rule['mutate'] = (_, baseline) => baseline(3);
    const scripts = [replay, flip, later, () => source];
    const rules = scripts.map((mutate, i) => ({ ...pull, call: i + 2, mutate }));
    const api = createHostileApi(peer, rules);
    const served = await api.request({ ...pull, input });
    flip(served, () => undefined);
    source.bytes[1] = 8;

    expect(await api.request(pull)).toEqual({ bytes: new Uint8Array([1, 2]) });
    await api.request(pull);
    expect(await api.request(pull)).toEqual(source);
    expect(await api.request(pull)).not.toBe(source);
    expect(input.since).toBe(0);
  });

  it('propagates fixture errors and rejects bad scripts and requests', async () => {
    const boom: Rule['mutate'] = () => {
      throw new Error('fixture broke');
    };
    const later: Rule['mutate'] = (_, baseline) => baseline(5);
    const rules = [boom, later].map((mutate, i) => ({ ...pull, call: i + 1, mutate }));
    const api = createHostileApi(honest, rules);
    await expect(api.request(pull)).rejects.toThrow('fixture broke');
    await expect(api.request(pull)).rejects.toThrow('no baseline: pull bob 5');
    const down = createHostileApi(() => Promise.reject(new Error('peer down')));
    await expect(down.request(pull)).rejects.toThrow('peer down');

    const rule = { ...pull, call: 1, mutate: flip };
    expect(() => createHostileApi(honest, [rule, rule])).toThrow('duplicate rule');
    expect(() => createHostileApi(honest, [{ ...rule, call: 0 }])).toThrow();
    for (const bad of [{ operation: 'delete' }, { actor: 'a b' }, { extra: 1 }])
      await expect(api.request({ ...pull, ...bad } as ApiRequest)).rejects.toThrow();
  });

  it('captures id-only warnings and writes as copies', () => {
    const api = createHostileApi(honest);
    api.warn({ id: 'W5b', spaceId: ID });
    api.write({ spaceId: ID, recordId: ID, version: 1 });
    api.warnings().pop();
    api.writes().pop();

    expect(api.warnings()).toEqual([{ id: 'W5b', spaceId: ID }]);
    expect(api.writes()).toEqual([{ spaceId: ID, recordId: ID, version: 1 }]);
    expect(() => {
      api.warn({ id: 'W24' });
    }).toThrow();
    expect(() => {
      api.warn({ id: 'W3', note: 'lunch' } as { id: string });
    }).toThrow();
    expect(() => {
      api.write({ spaceId: ID, recordId: ID, version: 0 });
    }).toThrow();
  });
});

describe('fixtures', () => {
  it('keys the manifest to the attack table in document order', () => {
    const doc = readFileSync(new URL('../../../docs/client-verification.md', import.meta.url));
    const table = doc.toString().split('## Hostile-server tests')[1]!;
    const rows = [...table.matchAll(/^\| (.+?) +\|/gm)].slice(2).map((m) => m[1]);

    expect(rows).toHaveLength(35);
    expect(Object.keys(ATTACKS)).toEqual(rows);
    expect(Object.values(ATTACKS)).toEqual(rows.map((_, i) => i + 1));
  });

  it('signs certificates and bindings that verify, and fail once altered', async () => {
    const { cert, certSig, recipient } = await createActor('carol');
    const { umkPub, uekBindingSig, userId, serverName, uekPub } = recipient;
    const binding = { userId, serverName, uekPub };

    expect(C.verifyObject(C.deviceCertCodec, cert, certSig, umkPub).ok).toBe(true);
    expect(C.verifyObject(C.uekBindingCodec, binding, uekBindingSig, umkPub).ok).toBe(true);
    const altered = { ...cert, createdAt: 2 };
    expect(C.verifyObject(C.deviceCertCodec, altered, certSig, umkPub).ok).toBe(false);
    await expect(createActor('Not-Base32')).rejects.toThrow(C.IdentityError);
  });

  it('builds a verifiable row, stub and transition chain', async () => {
    const { alice, bob, genesis, transition, row, old, stub } = await createSpaceFixture();
    const ctx = { ...alice, canWrite: () => true, keys: [transition.ek] };
    const read = C.verifyRecord(row, ctx);
    if (read.status !== 'verified') throw new Error(read.status);

    expect(RecordInner.parse(read.inner).payload).toMatchObject({ amount: 2000 });
    expect(C.verifyStub(stub, alice).version).toBe(1);
    expect([row.recordId, row.version]).toEqual([old.recordId, 2]);
    expect([genesis.epoch, transition.epoch]).toEqual([0, 1]);
    expect(transition.state.members.has(C.memberKey(bob.writer.user))).toBe(true);
    const chain = [...genesis.records, ...transition.records, old, row].map(C.chainLinkOf);
    chain.slice(1).forEach((next, i) => {
      C.checkChainLink(chain[i]!, next);
    });
    expect(() => C.verifyStub({ ...stub, version: 2 }, alice)).toThrow('bad_signature');
  });
});
