import type { App, Session } from 'electron';

/**
 * The one gate of Offline mode. While it is on, nothing of this app connects to
 * another computer: not to our website, and not to anybody else. It is off until
 * somebody turns it on, and it knows nothing of a switch or a file.
 *
 * Every session of the app has it, for the pages and for what they load. What
 * the main process asks by itself goes through `gateFetch`. It can't reach into
 * another process: the engine of Lumen and the updater of macOS connect alone.
 */

/** Neither an answer of the website nor a sign-out: Offline mode is on. */
export class OfflineRefusal extends Error {
  readonly code = 'offline';
  constructor() {
    super('Offline mode is on');
    this.name = 'OfflineRefusal';
  }
}

/** Those that need no other computer. An unknown one counts as leaving. */
const INSIDE = new Set([
  ...['about:', 'blob:', 'data:', 'devtools:', 'file:'],
  ...['chrome:', 'chrome-extension:', 'tuturuuu-app:', 'tuturuuu-pages:'],
]);
const LOOPBACK = /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])$/;

/** Whether it leads to another computer. The engine of Lumen is on this one. */
export function leaves(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { hostname, protocol } = new URL(address);
  return !INSIDE.has(protocol) && !LOOPBACK.test(hostname);
}

let isStopped = false;
let coming = false;
/** Ends what the main process has under way. Each time on has its own. */
let running = new AbortController();
const listeners = new Set<(isOn: boolean) => void>();
const sessions = new Set<Session>();

export const isOn = (): boolean => isStopped;
/** It comes on now, and what is open ends first. `isOn` is still false. */
export const isComing = (): boolean => coming;
export const comes = (is: boolean): void => void (coming = is);
/** Nothing that needs a connection may begin: it is on, or it comes on. */
export const isQuiet = (): boolean => coming || isStopped;

/** Hears of each change, after it holds. Gives back how to stop hearing. */
export function onChange(listener: (isOn: boolean) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * Holds as soon as it returns. Turned on before the app is ready, it is there
 * before the first request. A page that is open keeps a socket that it already
 * uses, such as a WebSocket, until the page closes: Chromium closes only those
 * that are shared or idle.
 */
export function set(isNowOn: boolean): void {
  if (isNowOn === isStopped) return;
  isStopped = isNowOn;
  if (isStopped) {
    running.abort(new OfflineRefusal());
    running = new AbortController();
    for (const session of sessions) void closeSockets(session);
  }
  for (const listener of [...listeners]) listener(isStopped);
}

async function closeSockets(session: Session): Promise<void> {
  try {
    await session.closeAllConnections();
  } catch {
    console.warn('[offline] The connections of a session did not close');
  }
}

type Decide = (
  details: Electron.OnBeforeRequestListenerDetails,
  reply: (answer: Electron.CallbackResponse) => void
) => void;
/** What a session itself refuses, such as the local network. */
const rules = new WeakMap<Session, Decide>();

function guard(session: Session): void {
  sessions.add(session);
  session.webRequest.onBeforeRequest((details, reply) => {
    const mayGo = () => !isStopped || !leaves(details.url);
    if (!mayGo()) return reply({ cancel: true });
    const decide = rules.get(session);
    if (!decide) return reply({});
    // The rule may look a name up first, and the mode may come on meanwhile.
    decide(details, (answer) => reply(mayGo() ? answer : { cancel: true }));
  });
}

/** Before the app is ready, so that no session is without the gate. */
export function guardSessions(app: Pick<App, 'on'>): void {
  app.on('session-created', guard);
}

/**
 * The only way to look at the requests of a session. Electron keeps one
 * listener for each, so another one would take the gate away without a word.
 */
export function filterRequests(session: Session, decide: Decide): void {
  rules.set(session, decide);
  guard(session);
}

type Fetch = Session['fetch'];

/**
 * The only `fetch` of the main process that leaves this Mac. It refuses before
 * anything is sent, and ends a request under way when the mode comes on. An
 * answer that is half read may then fail with an error of Electron's own.
 */
export function gateFetch(
  web: { fetch: Fetch },
  input: Parameters<Fetch>[0],
  init?: Parameters<Fetch>[1]
): ReturnType<Fetch> {
  const isText = typeof input === 'string';
  if (!leaves(isText ? input : input.url)) return web.fetch(input, init);
  if (isStopped) return Promise.reject(new OfflineRefusal());
  const wanted = init?.signal ?? (isText ? null : input.signal);
  const signal = wanted
    ? AbortSignal.any([wanted, running.signal])
    : running.signal;
  return web.fetch(input, { ...init, signal });
}
