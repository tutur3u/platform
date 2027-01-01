import { createHash } from 'node:crypto';
import {
  buildCalendarPostAuthRedirectUrl,
  checkCalendarOAuthRuntime,
} from './calendar-oauth-runtime';
import {
  CALENDAR_CONNECT_ERROR_PARAM,
  type CalendarConnectFailure,
} from './calendar-connect-failure';
import {
  type CalendarOAuthProvider,
  verifyCalendarOAuthState,
} from './calendar-oauth-state';
import { getGoogleCalendarOAuthConfig } from './google-oauth-config';
import { getMicrosoftOAuthConfig } from './microsoft-config';

/**
 * The browser's side of connecting a calendar: the page load that starts the
 * connection and the one that comes back from Google or Microsoft. A person is
 * looking at both, so a refusal never ends in a raw JSON answer.
 *
 * A mounted Calendar reads Web's access token and cannot renew it, and it may
 * end while the person is at the provider. The return is then parked in an
 * HttpOnly cookie that only the callback receives, Web's sign-in page renews
 * the session, and the callback runs once with the parked values. The values
 * never travel in a sign-in URL. Every check of the callback still applies:
 * signed state, same user, workspace membership, PKCE and single use. Any other
 * refusal opens Calendar, which offers to start again with a new state.
 *
 * Each attempt has its own cookie, named after its state, and its own way back.
 * Two tabs therefore never finish each other's connection, and a cookie that
 * another subdomain plants under that name does not match its state.
 */
const START_PATHS: Record<string, CalendarOAuthProvider> = {
  '/api/v1/calendar/auth': 'google',
  '/api/v1/calendar/auth/microsoft': 'microsoft',
};
const CALLBACK_PATHS: Record<string, CalendarOAuthProvider> = {
  '/api/v1/calendar/auth/callback': 'google',
  '/api/v1/calendar/auth/microsoft/callback': 'microsoft',
};
export const PARKED_RETURN_COOKIE = '__Secure-calendar-oauth-return-';
const PARKED_HANDLE = /^[0-9a-f]{32}$/u;
/** A route names a reason that its status alone does not tell. */
export const CONNECT_FAILURE_HEADER = 'X-Calendar-Connect-Failure';
const START_PARAMS = ['wsId', 'accountId', 'reconnect', 'navigation'];
const RESUME_PARAM = 'resume';
const PARKED_SECONDS = 300;
/** Browsers drop a cookie above 4096 bytes, name and attributes included. */
const PARKED_MAX_LENGTH = 3500;
const LOGOUT_FENCE_COOKIE = '__Host-tuturuuu_app_signed_out';

type Base = { basePath: string; isRoot: boolean };

/** A page that a person opens, never a frame, a script or a file. */
function isPageLoad(request: Request) {
  if (request.method !== 'GET') return false;
  const destination = request.headers.get('sec-fetch-dest');
  if (destination !== null) return destination === 'document';
  const mode = request.headers.get('sec-fetch-mode');
  if (mode !== null) return mode === 'navigate';
  return (request.headers.get('accept') ?? '')
    .split(',')
    .some((range) => range.split(';')[0]?.trim() === 'text/html');
}

/** The path as the router compares it, without repeated or final slashes. */
const routedPath = (path: string) =>
  `/${path.split('/').filter(Boolean).join('/')}`;

/** A HEAD request must not reach a callback, which saves the connection. */
export function isCalendarOAuthCallbackHead(method: string, appPath: string) {
  return method === 'HEAD' && routedPath(appPath) in CALLBACK_PATHS;
}

/** The value of a cookie the browser sent exactly once. */
function readCookie(request: Request, name: string) {
  const values = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`))
    .map((part) => part.slice(name.length + 1));
  return values.length === 1 ? (values[0] ?? null) : null;
}

const parkedHandle = (state: string) =>
  createHash('sha256').update(state).digest('hex').slice(0, 32);

/** The parked values of one attempt, or none when they don't belong to it. */
function readParkedReturn(request: Request, handle: string) {
  const parked = new URLSearchParams(
    decodeCookieValue(readCookie(request, PARKED_RETURN_COOKIE + handle) ?? '')
  );
  const code = parked.get('code');
  const state = parked.get('state');
  return code && state && parkedHandle(state) === handle
    ? new URLSearchParams({ code, state }).toString()
    : '';
}

function verifiedState(provider: CalendarOAuthProvider, state: string | null) {
  const secret =
    provider === 'google'
      ? (() => {
          const google = getGoogleCalendarOAuthConfig();
          return google.ok ? google.config.clientSecret : '';
        })()
      : getMicrosoftOAuthConfig().clientSecret;
  if (!secret) return null;
  const verified = verifyCalendarOAuthState(provider, state, secret);
  return verified.ok ? verified : null;
}

function failureReason(
  response: Response,
  params: URLSearchParams
): CalendarConnectFailure {
  const named = response.headers.get(CONNECT_FAILURE_HEADER);
  if (named === 'scope' || named === 'provider_account') return named;
  const denied = params.get('error');
  if (denied === 'access_denied' || denied === 'consent_declined')
    return 'cancelled';
  if (response.status === 401) return 'session';
  if (response.status === 403) return 'account';
  if (response.status === 400) return 'expired';
  return 'unavailable';
}

function needsSignIn(response: Response) {
  return (
    response.status === 401 ||
    (response.status === 403 &&
      response.headers.get('X-Tuturuuu-Auth-Assurance') === 'required')
  );
}

function redirect(target: URL) {
  return new Response(null, {
    status: 302,
    headers: {
      'Cache-Control': 'private, no-store',
      Location: target.href,
    },
  });
}

/** Web's sign-in page, returning through the mount's verify step. */
function signInUrl(
  request: Request,
  base: Base,
  returnTo: string,
  refused: Response
) {
  const { origin } = new URL(request.url);
  const verify = new URL(`${base.basePath}/verify-token`, origin);
  verify.searchParams.set('nextUrl', returnTo);
  const login = new URL('/login', origin);
  login.searchParams.set('returnUrl', verify.href);
  if (refused.status === 403) login.searchParams.set('mfa', 'totp');
  return login;
}

function parkedCookie(
  basePath: string,
  { handle, maxAge, value }: { handle: string; maxAge: number; value: string }
) {
  return [
    `${PARKED_RETURN_COOKIE}${handle}=${value}`,
    `Path=${basePath}/api/v1/calendar/auth/callback`,
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
  ].join('; ');
}

export type CalendarOAuthReturn = {
  /** The request the app handles: the original, or the parked return. */
  request: Request;
  /** Replaces a refusal with a redirect; any other answer stays as it is. */
  settle: (response: Response) => Response;
  /** Adds the final headers, after the mount scoped the app's own cookies. */
  finish: (response: Response) => Response;
};

/** Null for every request that is not a page load of this journey. */
export function openCalendarOAuthReturn(
  request: Request,
  appPath: string,
  base: Base
): CalendarOAuthReturn | null {
  if (!isPageLoad(request)) return null;
  const url = new URL(request.url);
  const path = routedPath(appPath);
  const callback = CALLBACK_PATHS[path];
  const start =
    url.searchParams.get('navigation') === '1' ? START_PATHS[path] : undefined;
  const found = callback ?? start;
  if (!found) return null;
  const provider: CalendarOAuthProvider = found;

  const resume = url.searchParams.get(RESUME_PARAM);
  const resumed = resume !== null;
  // Only Google comes back to the mount, so only its return is ever parked.
  const canPark = callback === 'google' && !base.isRoot;
  let current = request;
  let cookie: Parameters<typeof parkedCookie>[1] | null = null;
  if (callback && resume !== null) {
    // Only the parked values count; nothing from this URL joins them.
    url.search = '';
    if (canPark && PARKED_HANDLE.test(resume)) {
      url.search = readParkedReturn(request, resume);
      cookie = { handle: resume, maxAge: 0, value: '' };
    }
    current = new Request(url, request);
  }
  const params = url.searchParams;

  function failed(response: Response) {
    const reason = failureReason(response, params);
    const origin = base.isRoot
      ? checkedPublicOrigin()
      : `${url.origin}${base.basePath}`;
    if (!origin) return response;
    // The signed state names the workspace, except for another person.
    const wsId =
      reason === 'account'
        ? null
        : callback
          ? (verifiedState(provider, params.get('state'))?.wsId ?? null)
          : params.get('wsId');
    return redirect(
      buildCalendarPostAuthRedirectUrl(origin, wsId, {
        provider,
        [CALENDAR_CONNECT_ERROR_PARAM]: reason,
      })
    );
  }

  return {
    request: current,
    settle(response) {
      if (response.status < 400) return response;
      // After an app sign-out the person first confirms the account, which
      // Calendar's own page asks for.
      const signedOut = (request.headers.get('cookie') ?? '').includes(
        `${LOGOUT_FENCE_COOKIE}=`
      );
      if (!base.isRoot && !resumed && !signedOut && needsSignIn(response)) {
        if (start) {
          const again = new URLSearchParams({ [RESUME_PARAM]: '1' });
          for (const name of START_PARAMS) {
            const value = params.get(name);
            if (value !== null) again.set(name, value);
          }
          return redirect(
            signInUrl(request, base, `${path}?${again}`, response)
          );
        }
        const code = params.get('code');
        const state = params.get('state');
        const value =
          code && state
            ? encodeURIComponent(
                new URLSearchParams({ code, state }).toString()
              )
            : '';
        if (
          canPark &&
          state &&
          value &&
          value.length <= PARKED_MAX_LENGTH &&
          verifiedState(provider, state)
        ) {
          const handle = parkedHandle(state);
          cookie = { handle, maxAge: PARKED_SECONDS, value };
          return redirect(
            signInUrl(
              request,
              base,
              `${path}?${RESUME_PARAM}=${handle}`,
              response
            )
          );
        }
      }
      return failed(response);
    },
    finish(response) {
      const headers = new Headers(response.headers);
      // This address holds the provider's values, so no other site learns it.
      headers.set('Referrer-Policy', 'no-referrer');
      if (cookie)
        headers.append('Set-Cookie', parkedCookie(base.basePath, cookie));
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    },
  };
}

function decodeCookieValue(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return '';
  }
}

function checkedPublicOrigin() {
  const runtime = checkCalendarOAuthRuntime();
  return runtime.ok ? runtime.publicOrigin : null;
}
