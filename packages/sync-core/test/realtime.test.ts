import { afterEach, expect, it, vi } from 'vitest';
import { startRealtime } from '../src/client/realtime.js';

type Options = Parameters<typeof startRealtime>[0];
const apiBase = 'https://api.example.org/base/';
const a = '01890a5d-ac96-774b-bcce-b302499b0001';
const b = a.slice(0, -1) + '2';
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
function setup() {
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
  const options = { apiBase, request, connect, pull, subscriptions, spaces: () => [a, b] };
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
  await tick(5000);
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
  expect(() => startRealtime({ ...options, apiBase: apiBase + '?bad' })).toThrow();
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
  await tick(20000);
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
