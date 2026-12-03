import { getSupabaseCookieOptions } from '@tuturuuu/supabase/next/common';
import type { NextResponse } from 'next/server';

const EXPIRED = 'Thu, 01 Jan 1970 00:00:00 GMT';
const SAFE_COOKIE_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/u;

function sharedCookieScope(supabaseUrl: string | undefined, requestUrl: URL) {
  if (!supabaseUrl) return null;
  try {
    const { domain, secure } = getSupabaseCookieOptions(
      supabaseUrl,
      requestUrl
    );
    return domain ? { domain, secure: secure === true } : null;
  } catch {
    return null;
  }
}

/**
 * Expires Supabase auth cookies in every scope a browser can hold them in.
 * On a shared Tuturuuu host the session writers set them on the shared
 * domain (`Domain=.tuturuuu.com`), and a browser drops a cookie only when the
 * expiry names the same domain. A host-only clear alone leaves the shared
 * cookie in place, so the browser keeps sending it on every request.
 */
export function expireSupabaseAuthCookies(
  response: NextResponse,
  cookieNames: readonly string[],
  {
    requestUrl,
    supabaseUrl,
  }: { requestUrl: URL; supabaseUrl: string | undefined }
) {
  const names = cookieNames.filter((name) => SAFE_COOKIE_NAME.test(name));
  for (const name of names) {
    response.cookies.set(name, '', {
      expires: new Date(0),
      maxAge: 0,
      path: '/',
    });
  }

  const shared = sharedCookieScope(supabaseUrl, requestUrl);
  if (!shared) return;
  // Raw headers, written after the host-only clears: ResponseCookies keeps
  // one entry per name and rewrites every Set-Cookie header on each `set`.
  for (const name of names) {
    response.headers.append(
      'set-cookie',
      [
        `${name}=`,
        `Domain=${shared.domain}`,
        'Path=/',
        `Expires=${EXPIRED}`,
        'Max-Age=0',
        'SameSite=Lax',
        ...(shared.secure ? ['Secure'] : []),
      ].join('; ')
    );
  }
}
