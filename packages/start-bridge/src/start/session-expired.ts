/**
 * Sign-in session ends seen by the bridge.
 *
 * The app proxy answers a server function (page load or server action) with a
 * plain JSON 401 when the sign-in session fails. Start hands such a body to
 * the caller as the function's result, so the bridge fetch marks it (see
 * `markProxySessionRejection`) and the page loader decides what to do:
 *
 * - entering a page: reload that page once, so the proxy sends the person
 *   through sign-in and back (nothing typed on it can be lost yet);
 * - revalidating the page already shown: keep it, with everything typed in
 *   it, and offer "Sign in again" in a new tab. Never reload by itself.
 */

/** Key the bridge fetch adds to a proxy 401 body. */
export const SESSION_EXPIRED_MARKER = '__tuturuuuSessionExpired';

export class BridgeSessionExpiredError extends Error {
  readonly status = 401;
  /** Only a page being entered may reload by itself. */
  readonly autoReload: boolean;

  constructor(options: { autoReload: boolean }) {
    super('Sign-in session ended');
    this.name = 'BridgeSessionExpiredError';
    this.autoReload = options.autoReload;
  }
}

export function isBridgeSessionExpiredError(
  error: unknown
): error is BridgeSessionExpiredError {
  return (
    error instanceof BridgeSessionExpiredError ||
    (typeof error === 'object' &&
      error !== null &&
      (error as { name?: unknown }).name === 'BridgeSessionExpiredError')
  );
}

/** Whether a server function's result is a marked proxy 401. */
export function isSessionExpiredPayload(value: unknown) {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>)[SESSION_EXPIRED_MARKER] === true
  );
}

/** Start marks every response its server-function handler wrote. */
const START_SERIALIZED_HEADER = 'x-tss-serialized';
const START_RAW_RESPONSE_HEADER = 'x-tss-raw';

/** Reasons the proxy guard stamps on a 401 for an ended sign-in session. */
const SESSION_GUARD_REASONS: ReadonlySet<string> = new Set([
  'app-session-unauthenticated',
  'auth-assurance-unauthenticated',
]);

/**
 * A 401 written by the proxy in front of a server function because the
 * sign-in session ended: not by the function itself (which may return its
 * own 401 response), and not by any other layer.
 */
export function isProxySessionRejection(response: Response) {
  return (
    response.status === 401 &&
    SESSION_GUARD_REASONS.has(
      response.headers.get('x-tuturuuu-guard-reason') ?? ''
    ) &&
    !response.headers.has(START_SERIALIZED_HEADER) &&
    !response.headers.has(START_RAW_RESPONSE_HEADER)
  );
}

/**
 * The proxy 401 as a marked JSON body. Callers other than the page loader
 * (server actions) still receive a plain non-throwing result, as before.
 */
export function markProxySessionRejection(response: Response) {
  // The browser already applied the real response's cookies.
  const headers = new Headers({
    'cache-control': 'no-store',
    'content-type': 'application/json',
  });
  return new Response(
    JSON.stringify({ error: 'Unauthorized', [SESSION_EXPIRED_MARKER]: true }),
    { status: 401, statusText: response.statusText, headers }
  );
}

export const SESSION_RELOAD_STORAGE_KEY = 'tuturuuu:bridge-session-reload';
/** One automatic reload per window: a second 401 inside it waits for a click. */
export const SESSION_RELOAD_WINDOW_MS = 30_000;

/**
 * Whether to reload automatically now, recording the attempt. A reload that
 * lands on another 401 within the window shows the "Sign in again" page
 * instead of looping. Storage that throws (private mode) never auto-reloads.
 */
export function claimSessionReload(
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
  now = Date.now()
): boolean {
  if (!storage) return false;
  try {
    const last = Number(storage.getItem(SESSION_RELOAD_STORAGE_KEY));
    if (
      Number.isFinite(last) &&
      last > 0 &&
      now - last < SESSION_RELOAD_WINDOW_MS
    )
      return false;
    storage.setItem(SESSION_RELOAD_STORAGE_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

function sessionStorageOrUndefined() {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}

/** Reload the current document so the proxy can route through sign-in. */
export function reloadForSignIn() {
  if (typeof window === 'undefined') return;
  window.location.reload();
}

/** Reload once automatically; returns whether a reload was started. */
export function reloadForSignInOnce(now = Date.now()) {
  if (!claimSessionReload(sessionStorageOrUndefined(), now)) return false;
  reloadForSignIn();
  return true;
}

/**
 * Sign in again in a new tab, keeping this page and anything typed in it.
 * The new tab loads this same page, which the proxy sends through sign-in;
 * the renewed session then serves this tab too.
 */
export function signInInNewTab() {
  if (typeof window === 'undefined') return;
  window.open(window.location.href, '_blank', 'noopener');
}

export const SESSION_EXPIRED_EVENT = 'tuturuuu:session-expired';

/** Tell the page its session ended while it stays shown. */
export function announceSessionExpired() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
}
