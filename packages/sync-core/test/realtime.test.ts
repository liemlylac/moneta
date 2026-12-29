import { afterEach, expect, it, vi } from 'vitest';
import { startRealtime } from '../src/client/realtime.js';

type Options = Parameters<typeof startRealtime>[0];
const apiBase = 'https://api.example.org/base/';
const a = '01890a5d-ac96-774b-bcce-b302499b0001';
const b = a.slice(0, -1) + '2';
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
function setup(random = () => 0) {
  vi.useFakeTimers();
  let serial = 0;
  const call = vi.fn(async () => ({ ticket: 'a&=' + String(++serial) }));
  const pull = vi.fn(async (_id: string) => {});
  const sockets: (Parameters<Options['connect']>[1] & {
    send: ReturnType<typeof vi.fn>;
    closePeer: ReturnType<typeof vi.fn>;
  })[] = [];
  const connect = vi.fn((_url: string, events: Parameters<Options['connect']>[1]) => {
    const send = vi.fn(),
      closePeer = vi.fn();
    sockets.push({ ...events, send, closePeer });
    return { send, close: closePeer };
  });
  const request = { call } as unknown as Options['request'];
  const subscriptions = () => ['u_alice'];
  const options = { random, apiBase, request, connect, pull, subscriptions, spaces: () => [a, b] };
  const stop = startRealtime(options);
  return { stop, sockets, call, connect, pull, options };
}
afterEach(() => {
  vi.useRealTimers();
});

it('serializes pulls, folds bursts, keeps one trailing pull and isolates failures', async () => {
  const { sockets, pull, stop } = setup();
  await tick();
  const s = sockets[0]!;
  const hint = JSON.stringify({ type: 'seq', seq: 900, spaceId: a, records: [{}] });
  s.message(hint);
  await tick();
  expect(pull).not.toHaveBeenCalled();
  pull.mockImplementationOnce(() => new Promise((resolve) => setTimeout(resolve, 1)));
  s.open();
  await tick();
  s.open();
  for (const frame of [hint, hint, 42, '{', '{}', hint.replace(a, b).replace('900', '0')])
    s.message(frame);
  await tick();
  expect(pull.mock.calls).toEqual([[a]]);
  pull.mockRejectedValueOnce(new Error());
  await tick(1);
  expect(pull.mock.calls).toEqual([[a], [b], [a]]);
  await tick(30000);
  expect(pull.mock.calls.slice(3)).toEqual([[b]]);
  s.send.mockImplementation(() => {
    throw new Error();
  });
  s.message('{"type":"ping"}');
  expect(s.closePeer).toHaveBeenCalledOnce();
  stop();
});

it('pongs, times out, rejects reused tickets, restores subscriptions and ignores stale events', async () => {
  const { sockets, call, connect, pull, stop } = setup();
  await tick();
  expect(connect.mock.calls[0]?.[0]).toBe(
    'wss://api.example.org/base/_moneta/client/v1/realtime?ticket=a%26%3D1',
  );
  const s = sockets[0]!;
  s.open();
  s.message('{"type":"ping","extra":1}');
  await tick(30000);
  const sub = '{"type":"presence.subscribe","userIds":["u_alice"]}';
  expect(s.send.mock.calls).toEqual([[sub], ['{"type":"pong"}'], ['{"type":"ping"}']]);
  s.message('{"type":"pong"}');
  await tick(59999);
  expect(s.closePeer).not.toHaveBeenCalled();
  call.mockResolvedValueOnce({ ticket: 'a&=1' });
  await tick(5001);
  expect(s.closePeer).toHaveBeenCalledOnce();
  expect(connect).toHaveBeenCalledOnce();
  await tick(10000);
  sockets[1]!.open();
  s.close();
  s.message('{"type":"revoked"}');
  await tick();
  expect(sockets[1]!.send).toHaveBeenCalledWith(sub);
  expect(pull.mock.calls).toEqual([[a], [b], [a], [b]]);
  sockets[1]!.message('{"type":"revoked"}');
  expect(sockets[1]!.closePeer).toHaveBeenCalledOnce();
  stop();
  await tick(60000);
  expect(call).toHaveBeenCalledTimes(3);
});

it('polls through stalled upgrades and failed requests, discards late tickets after stop', async () => {
  const { sockets, call, pull, connect, stop, options } = setup();
  expect(() => startRealtime({ ...options, apiBase: 'http://example.org' })).toThrow();
  for (const invalid of [
    apiBase + '?bad',
    apiBase + '#frag',
    'https://user@example.org',
    'https://:pass@example.org',
  ])
    expect(() => startRealtime({ ...options, apiBase: invalid })).toThrow('Invalid API base');
  await tick(29999);
  expect(pull).not.toHaveBeenCalled();
  call.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ ticket: '' });
  await tick(10001);
  sockets[0]!.open();
  expect(sockets[0]!.closePeer).toHaveBeenCalledOnce();
  call.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20000));
    return { ticket: 'late' };
  });
  await tick(30000);
  expect(pull.mock.calls).toEqual([[a], [b], [a], [b]]);
  stop();
  await tick(60000);
  expect(connect).toHaveBeenCalledOnce();
});

it('refuses an upgrade at the deadline even before suspended timers run', async () => {
  const { sockets, pull, stop } = setup();
  await tick();
  vi.setSystemTime(Date.now() + 30000);
  sockets[0]!.open();
  await tick();
  expect(sockets[0]!.closePeer).toHaveBeenCalledOnce();
  expect(pull).not.toHaveBeenCalled();
  stop();
});

it('doubles jittered retries through revocation and unsolicited pongs until a heartbeat succeeds', async () => {
  const { sockets, call, stop } = setup(() => 0.5);
  await tick();
  for (const [i, wait] of [
    5500, 11000, 22000, 44000, 88000, 176000, 270000, 270000, 5500,
  ].entries()) {
    const s = sockets[i]!;
    s.open();
    if (i === 8) await tick(30000);
    s.message('{"type":"pong"}');
    s.message('{"type":"revoked"}');
    await tick(wait - 1);
    expect(call).toHaveBeenCalledTimes(i + 1);
    await tick(1);
    expect(call).toHaveBeenCalledTimes(i + 2);
  }
  stop();
});

it('rejects a ticket at expiry before the timeout runs', async () => {
  const { connect, stop } = setup();
  vi.setSystemTime(Date.now() + 30000);
  await tick();
  expect(connect).not.toHaveBeenCalled();
  stop();
});

it('ignores stale opens and frames, duplicate opens and non-UUID hints', async () => {
  const { sockets, pull, stop } = setup();
  await tick();
  const old = sockets[0]!;
  old.close();
  old.open();
  await tick(5000);
  expect(old.send).not.toHaveBeenCalled();
  expect(pull).not.toHaveBeenCalled();
  const current = sockets[1]!;
  current.open();
  await tick();
  current.open();
  old.message(JSON.stringify({ type: 'seq', seq: 1, spaceId: a }));
  old.message('{"type":"revoked"}');
  current.message('{"type":"seq","seq":1,"spaceId":"invalid"}');
  await tick();
  expect(current.closePeer).not.toHaveBeenCalled();
  expect(current.send).toHaveBeenCalledOnce();
  expect(pull.mock.calls).toEqual([[a], [b]]);
  stop();
});

it('retries only listed failures and forgets a successful retry', async () => {
  const { sockets, pull, stop } = setup();
  await tick();
  const s = sockets[0]!;
  s.open();
  await tick();
  const other = a.slice(0, -1) + '3';
  pull.mockRejectedValueOnce(new Error()).mockRejectedValueOnce(new Error());
  for (const spaceId of [other, a]) s.message(JSON.stringify({ type: 'seq', seq: 1, spaceId }));
  await tick(30000);
  s.message('{"type":"pong"}');
  await tick(30000);
  expect(pull.mock.calls).toEqual([[a], [b], [other], [a], [a]]);
  stop();
});

it('closes a live socket and cancels queued pulls, polling and reconnect on stop', async () => {
  const { sockets, pull, call, stop } = setup();
  await tick();
  const s = sockets[0]!;
  s.open();
  stop();
  expect(s.closePeer).toHaveBeenCalledOnce();
  await tick(60000);
  expect(pull).not.toHaveBeenCalled();
  expect(call).toHaveBeenCalledOnce();
});
