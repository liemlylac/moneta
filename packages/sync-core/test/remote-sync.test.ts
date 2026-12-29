import { MemoryCertificateStore } from '../src/local/certificate-store.js';
import { expect, it, vi } from 'vitest';
import { createRemoteSync } from '../src/client/remote-sync.js';
import { RequestError } from '../src/client/request.js';
import { MemoryTrustStore } from '../src/local/trust-store.js';
import { MemoryLocalStore } from '../src/local/memory-store.js';
import type { ClientWarning } from '../src/local/warnings.js';
const spaceId = '01890a5d-ac96-774b-bcce-b30200000001';
const record = {
  spaceId,
  recordId: '01890a5d-ac96-774b-bcce-b30200000003',
  authorDeviceId: '01890a5d-ac96-774b-bcce-b30200000004',
  ...{ epoch: 0, schemaVersion: 1, format: 1, version: 1, devSeq: 1 },
  ...{ prevHash: new Uint8Array(32), nonce: new Uint8Array(24) },
  ...{ ciphertext: new Uint8Array(272), signature: new Uint8Array(64) },
};
const copy = { record, deleted: false };
const ownUser = { userId: 'u_a', serverName: 'a.example' };
async function setup() {
  const trust = new MemoryTrustStore();
  await trust.pin('own', { ...ownUser, umkPub: new Uint8Array(32) });
  const warnings: ClientWarning[] = [];
  const call = vi.fn();
  const ctx = {
    ownUser,
    certificates: new MemoryCertificateStore(),
    openEvidence: async () => undefined,
  };
  const remote = createRemoteSync({ call }, trust, ctx, (w) => warnings.push(w));
  return { trust, warnings, remote, call, store: new MemoryLocalStore() };
}
it('routes chat history and genesis by pin even after omission', async () => {
  const { remote, call, store, warnings } = await setup();
  await expect(remote.beginPull(spaceId, store)).rejects.toThrow(RequestError);
  const space = { spaceId, kind: 'chat', headSeq: 1, homeServer: ownUser.serverName };
  call.mockResolvedValueOnce({ spaces: [space] }).mockResolvedValueOnce({ spaces: [] });
  expect(await remote.list()).toEqual([space]);
  expect(await remote.list()).toEqual([]);
  call.mockRejectedValueOnce(new RequestError('spaces.members', 'server', { code: 'forbidden' }));
  const run = await remote.beginPull(spaceId, store);
  expect(run.serverMembers).toBeUndefined();
  for (const query of [
    { before: 5, limit: 1 },
    { since: 0, limit: 1 },
  ]) {
    call.mockResolvedValueOnce({ records: [null], nextSeq: 4, hasMore: true });
    expect(await run.pull(query)).toMatchObject({ entries: [{ kind: 'rejected' }] });
    expect(call.mock.lastCall).toMatchObject([
      { id: 'messages.pull' },
      { params: { spaceId }, query },
    ]);
  }
  const response = { results: [{ recordId: record.recordId, outcome: 'row', seq: 2 }] };
  call.mockResolvedValueOnce(response);
  const pushed = await remote.push(spaceId, [copy], record.recordId);
  expect(pushed.response).toEqual(response);
  const query = { kind: 'chat', parentSpaceId: record.recordId };
  expect(call.mock.lastCall).toMatchObject([
    { id: 'messages.push' },
    { params: { spaceId }, query, body: pushed.request },
  ]);
  expect(warnings).toEqual([]);
});
it('signals invalid push answers and propagates unrelated failures', async () => {
  const { remote, call, trust, warnings } = await setup();
  await trust.pinSpaceKind(spaceId, 'ledger');
  for (const failure of ['invalid_response', 'transport'] as const) {
    const error = new RequestError('sync.push', failure);
    call.mockRejectedValueOnce(error);
    await expect(remote.push(spaceId, [copy])).rejects.toBe(error);
    expect(call.mock.lastCall?.[0]).toMatchObject({ id: 'sync.push' });
  }
  expect(warnings).toEqual([{ code: 'W12', spaceId, recordId: record.recordId }]);
  call.mockRejectedValueOnce(new RequestError('auth.refresh', 'invalid_response'));
  await expect(remote.directory('u_a')).rejects.toMatchObject({ endpointId: 'auth.refresh' });
});
it('shares missing directories across concurrent unknown devices and retries next pull', async () => {
  const { remote, call, trust, store } = await setup();
  await trust.pinSpaceKind(spaceId, 'ledger');
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const members = Array.from({ length: 501 }, (_, i) => ({
    userId: `u_b${letters.charAt(Math.floor(i / 26))}${letters.charAt(i % 26)}`,
    role: 'admin',
  }));
  for (let i = 1; i <= 2; i++) {
    call
      .mockResolvedValueOnce({ members })
      .mockRejectedValueOnce(new RequestError('keys.directory', 'server', { code: 'not_found' }))
      .mockRejectedValueOnce(new RequestError('keys.directory', 'invalid_response'));
    const { lookup } = await remote.beginPull(spaceId, store);
    const both = await Promise.all([lookup.fetch(spaceId), lookup.fetch(record.recordId)]);
    expect(both).toEqual([undefined, undefined]);
    expect(call).toHaveBeenCalledTimes(i * 501);
  }
});
