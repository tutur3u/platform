import { offlineOn } from '../errors';
import type { Fetch } from './pinned-fetch';

/**
 * Offline for the whole of Lumen, chosen by whoever starts it and fixed until it ends: a part that began before a change
 * could not be trusted to have heard of it. While it is on, nothing is sent to another computer, also not to one at home.
 */
export const OFFLINE = 'LUMEN_OFFLINE';
/** Only a missing variable or `0` leaves it off. Any other value turns it on, so a slip never lets anything out. */
export const offlineIn = (value: string | undefined) => value !== undefined && value !== '0';
const on = offlineIn(process.env[OFFLINE]);
export const isOffline = () => on;

/** Asked by everything that would reach another computer without `fetch`, before it begins. */
export function refuseOffline() { if (on) throw offlineOn(); }

/**
 * LM Studio on this computer can have a request answered by another one that the person linked to it, and does not say so.
 * So offline it gets no words, loads nothing and its command is not run, which would also open the app when it is closed.
 */
export function refuseLmStudio() { if (on) throw offlineOn('offline_lmstudio'); }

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

// Put in place as soon as this file is read, which the command line does before anything else: all of Lumen and the
// libraries in it take `fetch` from here when they need it.
if (on) {
  // Otherwise even a request to this computer would go to a proxy first.
  for (const name of Object.keys(process.env)) if (/^(?:https?|all)_proxy$/i.test(name)) delete process.env[name];
  const { fetch: open, WebSocket: Socket } = globalThis;
  globalThis.fetch = Object.assign(closedFetch((input, init) => open(input, init)), { preconnect: () => { throw offlineOn(); } });
  globalThis.WebSocket = class extends Socket {
    constructor(address: string | URL, ...rest: [protocols?: string | string[]]) {
      const { href } = new URL(address);
      if (!staysOnComputer(href)) throw offlineOn();
      super(href, ...rest);
    }
  };
}
