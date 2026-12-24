import { Socket } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { advanceProgress, createFixturePresenter, deviceLabel } from '../../src/index.js';
import { formatMinorUnits, historyText, itemLabel, progressText } from '../../src/index.js';
import { removalText, ScreenModel, SCREENS } from '../../src/index.js';
import type { ActionPort, ProgressState, ScreenId } from '../../src/index.js';

const walletId = '01890000-0000-7000-8000-000000000001';
const member = { walletId, userId: 'u_ab', serverName: 'a.example' };
const fetch = vi.fn();
const webSocket = vi.fn();
let spies: object[] = [];

beforeEach(() => {
  spies = [vi.spyOn(Socket.prototype, 'connect'), fetch, webSocket];
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('WebSocket', webSocket);
});

afterEach(() => {
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('navigates every fixture screen from the package root', () => {
  const { model, calls } = createFixturePresenter();
  for (const screen of Object.keys(SCREENS) as ScreenId[]) {
    expect(model.go(screen).view).toMatchObject({ screen, status: 'idle' });
  }
  expect(calls).toEqual([]);
});

it('syncs a wallet through an injected peer, then renders it and resets', async () => {
  const total = 50_000;
  let progress: ProgressState = new Map();
  const shown: string[] = [];
  const peer: Pick<ActionPort, 'openWallet'> = {
    openWallet: async ({ walletId: spaceId }) => {
      progress = advanceProgress(progress, { type: 'start', spaceId, total });
      for (let done = 0; done < total; done += 500) {
        progress = advanceProgress(progress, { type: 'received', spaceId, count: 500 });
        progress = advanceProgress(progress, { type: 'checked', spaceId, count: 500 });
        const { downloaded, checked } = progress.get(spaceId)!;
        shown.push(progressText(downloaded, checked, total).verifying);
      }
      progress = advanceProgress(progress, { type: 'complete', spaceId });
    },
  };
  const model = new ScreenModel(peer as ActionPort);
  model.go('wallets', { wallets: [{ walletId, name: '<b>Home</b>' }] }).set('walletId', walletId);
  expect(await model.submit('openWallet')).toEqual({ status: 'done' });
  expect([shown[0], shown.at(-1)]).toEqual(['Verifying 500/50000', 'Verifying 50000/50000']);
  expect(progress.get(walletId)?.complete).toBe(true);
  expect(advanceProgress(progress, { type: 'reset', spaceId: walletId }).size).toBe(0);
});

it('renders large amounts and labels, and refuses hostile values', () => {
  const amount = BigInt(Number.MAX_SAFE_INTEGER) * -1000n;
  expect(formatMinorUnits(amount, 'VND')).toBe('-9007199254740991000 VND (minor units)');
  expect(() => formatMinorUnits(2 ** 53, 'VND')).toThrow(RangeError);
  expect(() => formatMinorUnits(1, '<script>')).toThrow(RangeError);
  expect(() => progressText(1, 2)).toThrow(RangeError);
  expect(deviceLabel('software', true, 'web')).toMatchObject({ level: 'Software' });
  expect(itemLabel('newer_format', false, false)).toBe('update to read it');
  expect(historyText('from-join')).not.toBe(historyText('all'));
  expect(removalText()).toContain('does not erase');
});

it('reports an invalid form without calling the port and keeps nothing on the next screen', async () => {
  const { model, calls } = createFixturePresenter();
  model.go('invite').set('walletId', walletId).set('userId', '<img>');
  expect(await model.submit('invite')).toEqual({
    status: 'invalid',
    fields: ['userId', 'serverName'],
  });
  expect(calls).toEqual([]);
  model.set('userId', member.userId).set('serverName', member.serverName);
  expect(await model.submit('invite')).toEqual({ status: 'done' });
  expect(() => model.go('members', { members: [{ ...member, role: 'owner' }] })).toThrow();
  expect(model.go('members').view.fields.every((field) => field.value === '')).toBe(true);
});
