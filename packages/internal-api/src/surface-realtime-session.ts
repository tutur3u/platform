import type { ChannelStatus, RealtimeJoin } from '@tuturuuu/realtime/channels';
import { InternalApiError } from './internal-api-error';

const terminalCodes = new Set([4003, 4409, 4503, 1008, 1009]);
const minute = 60_000;
const deadline = 15_000;
// A verification challenge permits a single probe across the mounted surfaces.
let challengeUntil = 0;
let probe: AbortSignal | undefined;
let challengeStopped = false;

interface Options {
  mint(signal: AbortSignal): Promise<RealtimeJoin>;
  status(status: ChannelStatus): void;
  frame(raw: string): boolean;
}

export function openSurfaceSession({ mint, status, frame }: Options) {
  let closed = false;
  let controller: AbortController | undefined;
  let socket: WebSocket | undefined;
  let joined = false;
  let viewer = false;
  let retries = 0;
  let lastExpired = -Infinity;
  let attempts: number[] = [];
  let nextDelay: number | undefined;
  let due = 0;
  let wake: ReturnType<typeof setTimeout> | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  let refresh: ReturnType<typeof setTimeout> | undefined;
  let stable: ReturnType<typeof setTimeout> | undefined;
  let tokens = 60;
  let tokenTime = Date.now();

  function release() {
    clearTimeout(deadlineTimer);
    clearTimeout(refresh);
    clearTimeout(stable);
    controller?.abort();
    if (controller && probe === controller.signal) probe = undefined;
    controller = undefined;
    const old = socket;
    socket = undefined;
    joined = false;
    old?.close();
  }

  function close() {
    closed = true;
    clearTimeout(wake);
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('online', online);
    release();
  }

  function stop() {
    close();
    status('TIMED_OUT');
  }

  function arm(delay: number) {
    clearTimeout(wake);
    wake = undefined;
    nextDelay = delay;
    if (closed || document.visibilityState === 'hidden') return;
    due = Date.now() + delay;
    wake = setTimeout(attempt, delay);
  }

  function visibility() {
    if (nextDelay === undefined) return;
    if (document.visibilityState === 'hidden' && wake !== undefined) {
      arm(Math.max(0, due - Date.now()));
    } else if (document.visibilityState !== 'hidden') arm(nextDelay);
  }

  function online() {
    if (nextDelay !== undefined && document.visibilityState !== 'hidden')
      arm(0);
  }

  function retry(code?: number, error?: unknown) {
    if (closed) return;
    const wasProbe = controller && probe === controller.signal;
    release();
    if (
      error instanceof InternalApiError &&
      error.code === 'ABUSE_CHALLENGE_REQUIRED'
    ) {
      challengeUntil = Date.now() + 10 * minute;
      if (wasProbe) {
        challengeStopped = true;
        return stop();
      }
      status('CLOSED');
      arm(10 * minute);
      return;
    }
    if (
      terminalCodes.has(code ?? 0) ||
      (error instanceof InternalApiError && [401, 403].includes(error.status))
    )
      return stop();
    status('CLOSED');
    if (code === 4001 && Date.now() - lastExpired >= minute) {
      lastExpired = Date.now();
      arm(0);
      return;
    }
    if (
      code === 4008 ||
      code === 4013 ||
      (error instanceof InternalApiError && error.status === 429)
    )
      retries = Math.max(retries, 10);
    if (retries >= 13) return stop();
    const delay =
      retries < 10
        ? Math.floor(Math.random() * Math.min(30000, 500 * 2 ** retries))
        : minute;
    retries++;
    arm(delay);
  }

  async function attempt() {
    wake = undefined;
    nextDelay = undefined;
    if (closed) return;
    if (document.visibilityState === 'hidden') return arm(0);
    if (challengeStopped) return stop();
    const now = Date.now();
    attempts = attempts.filter((at) => now - at < minute);
    if (challengeUntil > now || probe || attempts.length >= 10) {
      arm(
        Math.max(
          challengeUntil - now,
          probe ? deadline : 0,
          attempts.length >= 10 ? attempts[0]! + minute - now : 0
        )
      );
      return;
    }
    const owner = new AbortController();
    controller = owner;
    if (challengeUntil) probe = owner.signal;
    attempts.push(now);
    deadlineTimer = setTimeout(() => retry(), deadline);
    try {
      const ticket = await mint(owner.signal);
      if (owner.signal.aborted) return;
      if (probe === owner.signal) {
        probe = undefined;
        challengeUntil = 0;
      }
      const endpoint = new URL(ticket.endpoint);
      if (
        endpoint.protocol !== 'wss:' &&
        !(
          endpoint.protocol === 'ws:' &&
          ['localhost', '127.0.0.1'].includes(endpoint.hostname)
        )
      )
        return stop();
      endpoint.searchParams.set('token', ticket.token);
      endpoint.searchParams.set('self', 'false');
      viewer = ticket.role === 'viewer';
      const current = new WebSocket(endpoint);
      socket = current;
      tokens = 60;
      tokenTime = now;
      const renew = async () => {
        deadlineTimer = setTimeout(() => retry(), deadline);
        try {
          const next = await mint(owner.signal);
          if (owner.signal.aborted) return;
          clearTimeout(deadlineTimer);
          if (next.endpoint !== ticket.endpoint) return retry();
          viewer = next.role === 'viewer';
          current.send(
            JSON.stringify({ type: 'authenticate', token: next.token })
          );
          refresh = setTimeout(renew, 45000);
        } catch (error) {
          if (!owner.signal.aborted) retry(undefined, error);
        }
      };
      const listening = { signal: owner.signal };
      current.addEventListener(
        'close',
        (event) => retry(event.code),
        listening
      );
      // The browser delivers close after error, including failed upgrades.
      current.addEventListener(
        'message',
        (event) => {
          if (
            typeof event.data !== 'string' ||
            new TextEncoder().encode(event.data).length > 65_536 ||
            !frame(event.data)
          )
            return stop();
          // ChannelRoom sends its presence snapshot immediately after admission.
          if (!joined) {
            joined = true;
            clearTimeout(deadlineTimer);
            stable = setTimeout(() => {
              retries = 0;
            }, 30000);
            refresh = setTimeout(renew, 45000);
            status('SUBSCRIBED');
          }
        },
        listening
      );
    } catch (error) {
      if (!owner.signal.aborted) retry(undefined, error);
    }
  }
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('online', online);
  if (document.visibilityState === 'hidden') arm(0);
  else void attempt();

  return {
    close,
    send(message: { type: string; event?: string; payload?: unknown }) {
      if (!joined || socket?.readyState !== WebSocket.OPEN)
        throw new Error('Realtime channel disconnected');
      if (
        viewer &&
        message.type === 'broadcast' &&
        message.event !== 'awareness'
      )
        return;
      const encoded = JSON.stringify(message);
      if (new TextEncoder().encode(encoded).length > 65_536)
        throw new Error('Realtime frame exceeds limit');
      const now = Date.now();
      tokens = Math.min(60, tokens + ((now - tokenTime) * 30) / 1000);
      tokenTime = now;
      if (tokens < 1) throw new Error('Realtime send rate exceeded');
      tokens--;
      socket.send(encoded);
    },
  };
}
