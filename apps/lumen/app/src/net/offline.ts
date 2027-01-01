import { AsyncLocalStorage } from 'node:async_hooks';
import { offlineOn, offlineStopped } from '../errors';
import type { Fetch } from './pinned-fetch';

/**
 * Offline for the whole of Lumen. Started with the variable, it stays on until Lumen ends. In the desktop app it can also
 * change while Lumen runs: it begins closed there and opens only once the app has said so. While it is on, nothing is sent
 * to another computer, also not to one at home.
 */
export const OFFLINE = 'LUMEN_OFFLINE';
/** Only a missing variable or `0` leaves it off. Any other value turns it on, so a slip never lets anything out. */
export const offlineIn = (value: string | undefined) => value !== undefined && value !== '0';
let on = offlineIn(process.env[OFFLINE]);
export const isOffline = () => on;

/** Asked by everything that would reach another computer without `fetch`, before it begins. */
export function refuseOffline() { refuseEnded(); if (on) throw offlineOn(); }

/**
 * LM Studio on this computer can have a request answered by another one that the person linked to it, and does not say so.
 * So offline it gets no words, loads nothing and its command is not run, which would also open the app when it is closed.
 */
export function refuseLmStudio() { refuseEnded(); if (on) throw offlineOn('offline_lmstudio'); }

/** This computer by its own number, or by the one name the system never looks up. Any other name could lead elsewhere. */
const HERE = /^(?:localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|\[::1\])$/;
/** What a model server on this computer would do on the internet for whoever asks: get or publish a model, sign in, search. */
const FOR_ANOTHER = /\/api\/(?:pull|push|create|me|signin|signout|web_search|web_fetch|experimental)(?:\/|$)|\/api\/v1\/models\/download\/?$/i;

/** Whether a request to this address stays on this computer. */
export function staysOnComputer(address: string | URL) {
  const { protocol, hostname, pathname } = new URL(address);
  if (['data:', 'blob:', 'file:'].includes(protocol)) return true;
  return ['http:', 'https:', 'ws:', 'wss:'].includes(protocol) && HERE.test(hostname) && !FOR_ANOTHER.test(pathname);
}

/** A `fetch` that reaches this computer only. An answer that points elsewhere is not followed. */
export function closedFetch(base: Fetch): Fetch {
  return async (input, init) => {
    // The text that was checked is the one that is used.
    const address = new URL(input instanceof Request ? input.url : String(input)).href;
    const { proxy, unix, redirect = input instanceof Request ? input.redirect : undefined } = (init ?? {}) as RequestInit & { proxy?: unknown; unix?: unknown };
    if (proxy || unix || !staysOnComputer(address)) throw offlineOn();
    return base(input instanceof Request ? input : address, { ...init, redirect: redirect === 'manual' ? 'manual' : 'error' });
  };
}

/** Ends everything that began while Lumen was open, the next time it closes. */
let open = new AbortController();
/** How many times Lumen closed while it ran. */
let closings = 0;
/** What has to follow a change: programs that Lumen started and that could reach another computer. */
const followers = new Set<{ follow: () => Promise<void>; closing?: () => void }>();
/** Commands under way that Lumen started. */
const commands = new Set<Command>();
interface Command { kill(signal: 'SIGKILL'): void; exited: Promise<unknown> }
let settled: Promise<unknown> = Promise.resolve();
const sockets = new Set<WebSocket>();

/** Tells work that failed whether Lumen closed since: a library in between can turn the reason into one of its own. */
export const offlineClosings = () => closings;
/** Work of several steps. Lumen may close between two of them, when no request is open that would end. */
const begun = new AsyncLocalStorage<number>();
/** Refuses a later step of work that was under way when Lumen closed. */
export function refuseEnded() { if ((begun.getStore() ?? closings) !== closings) throw offlineStopped(); }
/** Runs `work` as one: once Lumen has closed, nothing in it asks anyone again, also not this computer and not after it opened again. Work inside other work belongs to it. */
export const asOneWork = <T>(work: () => T): T => begun.run(begun.getStore() ?? closings, work);
/** A signal that also ends when Lumen closes. What begins while it is closed stays on this computer and goes on. */
export const untilOffline = (signal?: AbortSignal) => on ? signal ?? new AbortController().signal : signal ? AbortSignal.any([signal, open.signal]) : open.signal;
/** A command that must not outlast a closing: it is ended by force, as it could ignore a request, and its end is waited for. */
export function endWhenOffline<T extends Command>(child: T): T {
  commands.add(child);
  void child.exited.finally(() => { commands.delete(child); }).catch(() => {});
  return child;
}
/** `follow` is called after each change and waited for before the change counts as done, `closing` at the very moment Lumen closes. Gives the way to leave again. */
export function followOffline(follow: () => Promise<void>, closing?: () => void) {
  const follower = { follow, closing };
  followers.add(follower);
  return () => { followers.delete(follower); };
}

/** While Lumen is open: a request ends when it closes, up to the last byte of the answer, and keeps no connection for later. */
async function openFetch(base: Fetch, input: string | URL | Request, init?: RequestInit) {
  const asked = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const { signal } = open;
  try {
    return await base(input, { ...init, signal: asked ? AbortSignal.any([asked, signal]) : signal, keepalive: false });
  } catch (error) {
    throw signal.aborted && !asked?.aborted ? signal.reason : error;
  }
}

let gated = false;
/** Whether the switch can change while Lumen runs. */
export const canSwitch = () => gated;
/**
 * Puts the gate in the place of `fetch` and `WebSocket`. It looks at the switch each time, so a library that took it
 * before a change is held by it as well.
 */
export function gate() {
  if (gated) return;
  gated = true;
  // Otherwise even a request to this computer would go to a proxy first.
  for (const name of Object.keys(process.env)) if (/^(?:https?|all)_proxy$/i.test(name)) delete process.env[name];
  const { fetch: real, WebSocket: Socket } = globalThis;
  const send: Fetch = (input, init) => real(input, init);
  const closed = closedFetch(send);
  globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
    refuseEnded();
    return on ? closed(input, init) : openFetch(send, input, init);
    // A connection made ahead would outlast the switch.
  }, { preconnect: () => { throw offlineOn(); } });
  globalThis.WebSocket = class extends Socket {
    constructor(address: string | URL, ...rest: [protocols?: string | string[]]) {
      const { href } = new URL(address);
      const stays = staysOnComputer(href);
      refuseEnded();
      if (on && !stays) throw offlineOn();
      super(href, ...rest);
      if (stays) return;
      sockets.add(this);
      this.addEventListener('close', () => { sockets.delete(this); }, { once: true });
    }
  };
}

/** For the desktop app, before anything of Lumen is opened: nothing goes out until the app says that it may. */
export function beginClosed() {
  gate();
  on = true;
}

/**
 * Turns it on or off while Lumen runs, and answers once that is true for all that Lumen started. Nothing that was ended
 * begins again by itself. Closing takes hold at once: whoever asks next is refused, also when a program does not end.
 */
export function setOffline(offline: boolean): Promise<void> {
  if (!gated) throw new Error('No gate');
  if (offline !== on) {
    const ending: Promise<unknown>[] = [];
    if (offline) {
      on = true;
      closings += 1;
      open.abort(offlineStopped());
      // Bun can end one at once, which the types of a browser do not know.
      for (const socket of [...sockets] as (WebSocket & { terminate(): void })[]) socket.terminate();
      sockets.clear();
      for (const child of commands) { child.kill('SIGKILL'); ending.push(child.exited); }
      for (const { closing } of followers) closing?.();
    } else {
      open = new AbortController();
      on = false;
    }
    // One change after the other, and one that failed does not hold up the next.
    settled = settled.catch(() => {}).then(() => Promise.all([...ending, ...[...followers].map(({ follow }) => follow())]));
  }
  return settled.then(() => {});
}

// Put in place as soon as this file is read, which the command line does before anything else: all of Lumen and the
// libraries in it take `fetch` from here when they need it.
if (on) gate();
