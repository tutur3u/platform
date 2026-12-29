import {
  APP_LOGOUT_COOKIE_NAME,
  APP_SESSION_COOKIE_NAME,
  SUPABASE_AUTH_COOKIE_PATTERN,
  WEB_APP_SESSION_COOKIE_NAME,
} from '@tuturuuu/auth/app-session-core';
import { WORLDS_APEX_ORIGIN } from '../mount.ts';

const webCookies = new Set<string>([
  APP_LOGOUT_COOKIE_NAME,
  'tuturuuu_ended_sessions',
  APP_SESSION_COOKIE_NAME,
  WEB_APP_SESSION_COOKIE_NAME,
]);

/** A single bounded check against Web. No account identifiers in the URL or response. */
export async function matchesWebAccount(request: Request, token: string) {
  const cookies = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => {
      const name = part.split('=', 1)[0] ?? '';
      return (
        webCookies.has(name) ||
        SUPABASE_AUTH_COOKIE_PATTERN.test(
          name.replace(/^__(?:Host|Secure)-/u, '')
        )
      );
    });
  cookies.push('__Secure-worlds_session=' + token);
  try {
    const response = await fetch(
      new URL('/api/v1/auth/cross-app-return', WORLDS_APEX_ORIGIN),
      {
        method: 'HEAD',
        headers: { cookie: cookies.join('; ') },
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      }
    );
    if (response.status === 204) return true;
    return response.status === 401 ? false : null;
  } catch {
    return null;
  }
}
