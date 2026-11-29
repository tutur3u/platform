import {
  APP_SESSION_COOKIE_NAME,
  hasSupportedSupabaseAuthCookie,
  WEB_APP_SESSION_COOKIE_NAME,
} from '@tuturuuu/auth/app-session';
import { NextRequest } from 'next/server';

export function withoutAppSessionAuthHeaders(
  request: Pick<Request, 'headers'>
) {
  const headers = new Headers(request.headers);
  if (/^Bearer +ttr_app_/i.test(headers.get('authorization') ?? '')) {
    headers.delete('authorization');
  }

  const cookie = headers.get('cookie');
  if (cookie) {
    const nextCookie = cookie
      .split(';')
      .map((part) => part.trim())
      .filter((part) => {
        const name = part.split('=', 1)[0];
        return (
          name &&
          name !== APP_SESSION_COOKIE_NAME &&
          name !== WEB_APP_SESSION_COOKIE_NAME
        );
      })
      .join('; ');
    if (nextCookie) headers.set('cookie', nextCookie);
    else headers.delete('cookie');
  }

  return headers;
}

/**
 * Notification routes that prefer the browser Supabase identity still receive
 * Chat's host app-session cookie or the `ttr_app_` bearer the satellite proxy
 * attaches. `createClient` treats either marker as an app session and returns
 * an anonymous client, so a signed-in Supabase cookie becomes a 401.
 * Drop those markers before that read. The app session stays ineligible while
 * the Supabase cookie is present.
 */
export function supabaseSessionRequest(
  request: NextRequest,
  options?: { preferSupabaseSessionAuth?: boolean }
): NextRequest {
  if (
    !options?.preferSupabaseSessionAuth ||
    !hasSupportedSupabaseAuthCookie(request)
  ) {
    return request;
  }

  return new NextRequest(request.url, {
    headers: withoutAppSessionAuthHeaders(request),
    method: request.method,
  });
}
