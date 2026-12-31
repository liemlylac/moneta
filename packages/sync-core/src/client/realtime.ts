import * as wire from '@moneta/protocol';
import { z } from 'zod';
import type { createRequestClient } from './request.js';

interface Options {
  /** Same verified base and certified session as the request client. */
  apiBase: string;
  request: Pick<ReturnType<typeof createRequestClient>, 'call'>;
  /** Deliver events asynchronously. Never log the upgrade URL. */
  connect(
    url: string,
    events: {
      open(): void;
      message(data: unknown): void;
      close(): void;
    },
  ): { send(text: string): void; close(): void };
  /** Local spaces in sync order (personal first), including discovered candidates. */
  spaces(): readonly string[];
  /** Run the session's forward pullLoop from local storage. */
  pull(spaceId: string): Promise<unknown>;
  random?(): number;
  subscriptions?(): string[];
}
const period = 30_000;
const [ticketEndpoint] = wire.REALTIME_ENDPOINTS;
/** Start once per device session. Dispose before switching accounts. */
export function startRealtime(o: Options) {
  const base = new URL(z.url({ protocol: /^https$/ }).parse(o.apiBase));
  if (base.username || base.password || base.search || base.hash)
    throw new Error('Invalid API base');
  base.protocol = 'wss:';
  base.pathname = base.pathname.replace(/\/+$/, '') + wire.API_PREFIX + '/realtime';

  const used = new Set<string>();
  const pending = new Set<string>(),
    failed = new Set<string>();
  let draining = false;
  let stopped = false;
  let delay = 5000;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let detach: () => void;
  let live = false;

  async function drain() {
    draining = true;
    await Promise.resolve();
    for (const id of pending) {
      pending.delete(id);
      try {
        await o.pull(id);
        failed.delete(id);
      } catch {
        // A failed space must not stall the rest. Retry at the next heartbeat.
        if (o.spaces().includes(id)) failed.add(id);
      }
    }
    draining = false;
  }

  function schedule(ids: readonly string[]) {
    for (const id of ids) pending.add(id);
    if (!draining) void drain();
  }

  async function attempt() {
    let socket: ReturnType<Options['connect']> | undefined;
    const ended = () => detach !== disconnect || stopped;
    let awaitingPong = false;
    const deadline = Date.now() + period;
    let timer = setTimeout(disconnect, period);
    function disconnect() {
      if (detach !== disconnect) return;
      detach = () => {};
      live = false;
      clearTimeout(timer);
      if (!stopped) {
        // Keep jitter even at the cap so long outages don't synchronize clients.
        const spread = delay / 5;
        const wait = Math.min(delay, 300_000 - spread) + spread * (o.random ?? Math.random)();
        retry = setTimeout(() => void attempt(), wait);
        delay = Math.min(delay * 2, 300_000);
      }
      socket?.close();
    }
    detach = disconnect;

    function send(frame: wire.ClientMessage) {
      try {
        socket?.send(JSON.stringify(wire.ClientMessage.parse(frame)));
      } catch {
        disconnect();
      }
    }
    function beat() {
      if (awaitingPong) disconnect();
      else {
        awaitingPong = true;
        timer = setTimeout(beat, period);
        send({ type: 'ping' });
      }
    }
    function message(data: unknown) {
      if (ended() || !live || typeof data !== 'string') return;
      let frame: wire.ServerMessage;
      try {
        frame = wire.ServerMessage.parse(JSON.parse(data));
      } catch {
        return;
      }
      switch (frame.type) {
        case 'ping': {
          send({ type: 'pong' });
          return;
        }
        case 'pong':
          if (awaitingPong) delay = 5000;
          awaitingPong = false;
          break;
        case 'seq':
          schedule([frame.spaceId]);
          break;
        // Only HTTP session checks and signed evidence decide device access.
        case 'revoked':
          disconnect();
          break;
      }
    }
    try {
      if (!ticketEndpoint) throw new Error();
      const query = wire.RealtimeUpgradeQuery.parse(await o.request.call(ticketEndpoint));
      if (ended()) return;
      if (Date.now() >= deadline || used.has(query.ticket)) throw new Error();
      used.add(query.ticket);
      const url = new URL(base);
      url.searchParams.set('ticket', query.ticket);
      socket = o.connect(url.href, {
        close: disconnect,
        message,
        open() {
          if (ended() || live) return;
          if (Date.now() >= deadline) disconnect();
          else {
            live = true;
            clearTimeout(timer);
            timer = setTimeout(beat, period);
            schedule(o.spaces());
            if (o.subscriptions) send({ type: 'presence.subscribe', userIds: o.subscriptions() });
          }
        },
      });
    } catch {
      disconnect();
    }
  }
  const poll = setInterval(() => {
    schedule(live ? [...failed] : o.spaces());
  }, period);
  void attempt();
  return () => {
    stopped = true;
    clearInterval(poll);
    clearTimeout(retry);
    pending.clear();
    used.clear();
    detach();
  };
}
