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
 */
const START_PATHS: Record<string, CalendarOAuthProvider> = {
  '/api/v1/calendar/auth': 'google',
  '/api/v1/calendar/auth/microsoft': 'microsoft',
};
const CALLBACK_PATHS: Record<string, CalendarOAuthProvider> = {
  '/api/v1/calendar/auth/callback': 'google',
  '/api/v1/calendar/auth/microsoft/callback': 'microsoft',
};
export const PARKED_RETURN_COOKIE = '__Secure-calendar-oauth-return';
/** A route names a reason that its status alone does not tell. */
export const CONNECT_FAILURE_HEADER = 'X-Calendar-Connect-Failure';
const RESUME_PARAM = 'resume';
const PARKED_SECONDS = 300;
/** Browsers drop a cookie above 4096 bytes, name and attributes included. */
const PARKED_MAX_LENGTH = 3500;
const LOGOUT_FENCE_COOKIE = '__Host-tuturuuu_app_signed_out';

type Base = { basePath: string; isRoot: boolean };

function isNavigation(request: Request) {
  if (request.method !== 'GET') return false;
  const mode = request.headers.get('sec-fetch-mode');
  if (mode !== null) return mode === 'navigate';
  return (request.headers.get('accept') ?? '').includes('text/html');
}

function readCookie(request: Request, name: string) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const equals = part.indexOf('=');
    if (equals > 0 && part.slice(0, equals).trim() === name)
      return part.slice(equals + 1).trim();
  }
  return null;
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
  if (readCookie(request, LOGOUT_FENCE_COOKIE) !== null)
    login.searchParams.set('confirmAccount', '1');
  return login;
}

function parkedCookie(basePath: string, value: string, maxAge: number) {
  return [
    `${PARKED_RETURN_COOKIE}=${value}`,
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
  /** Adds or removes the parked return, after the mount scoped its cookies. */
  withCookies: (response: Response) => Response;
};

/** Null for every request that is not a page load of this journey. */
export function openCalendarOAuthReturn(
  request: Request,
  appPath: string,
  base: Base
): CalendarOAuthReturn | null {
  if (!isNavigation(request)) return null;
  const url = new URL(request.url);
  const callback = CALLBACK_PATHS[appPath];
  const start =
    url.searchParams.get('navigation') === '1'
      ? START_PATHS[appPath]
      : undefined;
  const found = callback ?? start;
  if (!found) return null;
  const provider: CalendarOAuthProvider = found;

  const resumed = url.searchParams.get(RESUME_PARAM) === '1';
  const parked = readCookie(request, PARKED_RETURN_COOKIE);
  let current = request;
  let cookie = callback && parked !== null ? { value: '', maxAge: 0 } : null;
  if (callback && resumed) {
    // Only the parked values count; nothing from this URL joins them.
    url.search = parked ? decodeURIComponentSafe(parked) : '';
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
      if (!base.isRoot && !resumed && needsSignIn(response)) {
        if (start) {
          const again = new URLSearchParams(params);
          again.set(RESUME_PARAM, '1');
          return redirect(
            signInUrl(request, base, `${appPath}?${again}`, response)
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
          value &&
          value.length <= PARKED_MAX_LENGTH &&
          verifiedState(provider, state)
        ) {
          cookie = { value, maxAge: PARKED_SECONDS };
          return redirect(
            signInUrl(request, base, `${appPath}?${RESUME_PARAM}=1`, response)
          );
        }
      }
      return failed(response);
    },
    withCookies(response) {
      if (!cookie) return response;
      const headers = new Headers(response.headers);
      headers.append(
        'Set-Cookie',
        parkedCookie(base.basePath, cookie.value, cookie.maxAge)
      );
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    },
  };
}

function decodeURIComponentSafe(value: string) {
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
