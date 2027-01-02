import { describe, expect, it } from 'vitest';
import { createFixturePresenter, ScreenModel, SCREENS } from '../src/presentation/screen-model.js';
import type { ActionName, ActionPort, ScreenId } from '../src/presentation/screen-model.js';

const id = '01890000-0000-7000-8000-000000000001';
const user = { userId: 'u_ab', serverName: 'a.example' };
const login = { email: 'a@a.example', password: 'fixture-secret' };
const tx = { walletId: id, amount: '-150', currency: 'VND', occurredAt: '5' };
const member = { walletId: id, ...user };
const key = Array(12).fill('word').join(' ');
type Row = [ScreenId, ActionName, Record<string, string>?, object?];
// prettier-ignore
const ROWS: Row[] = [
  ['server', 'connect', { serverName: 'a.example' }], ['recoveryDisplay', 'confirmSaved'],
  ['signup', 'createAccount', login], ['signup', 'signInGoogle'], ['signup', 'signInApple'],
  ['login', 'login', login], ['recoveryConfirm', 'confirmRecovery', { word1: 'ab', word2: 'cd' }],
  ['escrow', 'setEscrow', { escrowPassword: 'eight-ch' }], ['escrow', 'disableEscrow'], ['restore', 'restoreWithEscrow', { escrowPassword: 'x' }],
  ['restore', 'restoreWithRecoveryKey', { recoveryKey: key }],
  ['linkShow', 'startLink'], ['linkScan', 'approveLink', { qr: 'moneta://link/x' }],
  ['username', 'claimUsername', { username: 'JohnDoe' }, { username: 'johndoe' }],
  ['username', 'removeUsername'], ['sas', 'confirmSas'], ['sas', 'rejectSas'],
  ['contacts', 'lookupUsername', { handle: '@John:a.example' }, { handle: ['john', 'a.example'] }],
  ['contacts', 'acceptContact', { requestId: id }], ['contacts', 'ignoreContact', { requestId: id }],
  ['wallets', 'createWallet', { name: 'Home', baseCurrency: 'VND' }], ['wallets', 'openWallet', { walletId: id }],
  ['transaction', 'saveTransaction', tx, { ...tx, amount: -150, occurredAt: 5 }],
  ['invite', 'invite', member, { ...member, history: 'from-join' }],
  ['members', 'removeMember', member], ['revoke', 'revokeDevice', { deviceId: id, reason: 'retired' }],
];

function setup(settle: (signal: AbortSignal) => Promise<void> = () => Promise.resolve()) {
  const calls: unknown[] = [];
  const port = new Proxy({} as ActionPort, {
    get: (_, name) => (input: unknown, signal: AbortSignal) => {
      calls.push([name, input]);
      return settle(signal);
    },
  });
  const model = new ScreenModel(port);
  const open = (screen: ScreenId, values: Record<string, string> = {}) => {
    model.go(screen);
    for (const [name, value] of Object.entries(values)) model.set(name, value);
  };
  return { model, calls, open };
}

const run = (signal: AbortSignal) =>
  new Promise<void>((_, reject) => {
    signal.addEventListener('abort', () => {
      reject(new Error('aborted'));
    });
  });

describe('ScreenModel', () => {
  it('has a row or an empty action list for every screen', () => {
    const reached = new Set<string>([...ROWS.map(([screen]) => screen), 'devices']);
    expect([...reached].sort()).toEqual(Object.keys(SCREENS).sort());
  });

  it('records only action names in the fixture presenter', async () => {
    const { model, calls } = createFixturePresenter();
    await model.set('serverName', 'a.example').submit('connect');
    expect(calls).toEqual(['connect']);
  });

  it.each(ROWS)('%s: %s', async (screen, action, values = {}, expected = values) => {
    const { model, calls, open } = setup();
    open(screen, values);
    expect(await model.submit(action)).toEqual({ status: 'done' });
    expect(calls).toEqual([[action, expected]]);
  });

  it('masks secrets and drops them after a submit and on leave', async () => {
    const { model, open } = setup();
    const shown = () => [model.view.data, ...model.view.fields.map((f) => f.value)];
    open('login', login);
    expect(shown()).toEqual([undefined, login.email, '••••••']);
    await model.submit('login');
    expect(shown()).toEqual([undefined, login.email, '']);
    model.go('recoveryDisplay', { words: Array<string>(12).fill('ab') });
    expect(model.view.data).toBeDefined();
    open('login');
    expect(shown()).toEqual([undefined, '', '']);
  });

  it('refuses unknown names, bad values and bad screen data', async () => {
    const { model, calls, open } = setup();
    expect(() => model.set('nope', 'x')).toThrow('unknown field');
    expect(() => model.set('serverName', 5)).toThrow();
    await expect(model.submit('login')).rejects.toThrow('unknown action');
    expect(() => model.go('recoveryDisplay', { words: ['one'] })).toThrow();
    expect(() => model.go('server', { extra: 1 })).toThrow();
    expect(model.view.screen).toBe('server');
    for (const amount of ['1.5', '1e3', '-0', '9007199254740993']) {
      open('transaction', { ...tx, amount });
      const result = await model.submit('saveTransaction');
      expect(result).toEqual({ status: 'invalid', fields: ['amount'] });
    }
    expect(calls).toEqual([]);
  });

  it('reports failure and cancellation, and never runs two actions at once', async () => {
    const error = new Error('offline');
    const failing = setup(() => Promise.reject(error));
    failing.open('signup');
    expect(await failing.model.submit('signInApple')).toEqual({ status: 'failed', error });
    expect(failing.model.view.status).toBe('failed');
    const { model } = setup(run);
    for (const to of [undefined, 'signup'] as const) {
      model.go('signup');
      const first = model.submit('signInApple');
      expect(await model.submit('signInApple')).toEqual({ status: 'busy' });
      expect(model.view.status).toBe('busy');
      if (to) void model.go(to).submit('signInApple');
      else model.cancel();
      expect(await first).toMatchObject({ status: 'cancelled' });
      expect(model.view.status).toBe(to ? 'busy' : 'idle');
    }
  });
});

it('lists and revokes devices with UUIDv8 IDs', async () => {
  const { model, open, calls } = setup();
  const deviceId = id.replace('-7000-', '-8000-');
  const devices = [{ deviceId, securityLevel: 'software' }];
  model.go('devices', { devices });
  expect(model.view.data).toEqual({ devices });
  open('revoke', { deviceId, reason: 'retired' });
  expect(await model.submit('revokeDevice')).toEqual({ status: 'done' });
  expect(calls).toEqual([['revokeDevice', { deviceId, reason: 'retired' }]]);
});
