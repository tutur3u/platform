import { createServerClient } from '@supabase/ssr';
import type { Database } from '@tuturuuu/types';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { resolveTrustedForwardedHost } from '../forwarded-host';
import {
  getMalformedSupabaseAuthCookieNames,
  getNonCanonicalSupabaseAuthCookieNames,
  getSupabaseAuthCookieNames,
  isSupabaseAuthCookieNameForUrls,
  sanitizeSupabaseAuthCookies,
} from './auth-cookie-sanitizer';
import {
  checkEnvVariables,
  getHostOnlyCookieClearHeaders,
  getHostOnlyCookieClearHeadersForNames,
  getSupabaseAuthCookieUrls,
  getSupabaseCookieOptions,
} from './common';
import {
  isEndedSession,
  readEndedSessions,
  toSessionIdentity,
} from './ended-sessions';
import { sessionUserAgentHeaders } from './session-user-agent';
import type { SupabaseJwtPayload } from './user';

export { getMalformedSupabaseAuthCookieNames };

const SUPABASE_SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 400;

function extractForwardedHeaderValue(value: string | null) {
  return (
    value
      ?.split(',')
      .map((entry) => entry.trim())
      .find(Boolean) ?? null
  );
}

function resolveRequestUrlFromRequest(
  request: Pick<NextRequest, 'headers' | 'url'>
) {
  // A client-supplied X-Forwarded-Host must not pick the auth cookie domain:
  // honour it only for a configured origin, otherwise use the request Host.
  const forwardedHost = resolveTrustedForwardedHost(
    request.headers.get('x-forwarded-host')
  );
  const host =
    forwardedHost ?? extractForwardedHeaderValue(request.headers.get('host'));

  if (!host || /[\r\n]/u.test(host)) {
    return request.url;
  }

  const forwardedProto = forwardedHost
    ? extractForwardedHeaderValue(request.headers.get('x-forwarded-proto'))
    : null;
  const fallbackProtocol = (() => {
    try {
      return new URL(request.url).protocol.replace(/:$/u, '');
    } catch {
      return 'https';
    }
  })();
  const protocol = (forwardedProto ?? fallbackProtocol)
    .replace(/:$/u, '')
    .toLowerCase();

  return `${protocol === 'http' ? 'http' : 'https'}://${host}`;
}

export async function updateSession(request: NextRequest): Promise<{
  res: NextResponse;
  claims: SupabaseJwtPayload | null;
}> {
  try {
    let supabaseResponse = NextResponse.next({
      request,
    });

    const { url, key } = checkEnvVariables({ useSecretKey: false });
    const requestUrl = resolveRequestUrlFromRequest(request);
    const cookieOptions = getSupabaseCookieOptions(url, requestUrl);
    const mirrorCookieOptions = {
      domain: cookieOptions.domain,
      path: cookieOptions.path,
      sameSite: cookieOptions.sameSite,
      secure: cookieOptions.secure,
      ...(cookieOptions.httpOnly ? { httpOnly: true } : {}),
    };
    const authCookieUrls = getSupabaseAuthCookieUrls(url);
    const possibleHostOnlyAuthCookieNames = cookieOptions.domain
      ? getSupabaseAuthCookieNames(
          request.headers.get('cookie'),
          authCookieUrls
        )
      : [];
    const nonCanonicalAuthCookieNames = getNonCanonicalSupabaseAuthCookieNames(
      request.headers.get('cookie'),
      authCookieUrls
    );
    const sessionHeaders = sessionUserAgentHeaders(request.headers);
    const supabase = createServerClient<Database>(url, key, {
      ...(sessionHeaders ? { global: { headers: sessionHeaders } } : {}),
      cookieOptions,
      cookies: {
        getAll() {
          return sanitizeSupabaseAuthCookies(
            request.cookies.getAll(),
            authCookieUrls,
            (name, options) => {
              request.cookies.set(name, '');
              supabaseResponse.cookies.set(name, '', {
                ...mirrorCookieOptions,
                ...options,
              });
            },
            (name, value) => {
              request.cookies.set(name, value);
              supabaseResponse.cookies.set(name, value, {
                ...mirrorCookieOptions,
                maxAge: SUPABASE_SESSION_COOKIE_MAX_AGE_SECONDS,
              });
            }
          );
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options);
          });
          getHostOnlyCookieClearHeaders(cookiesToSet).forEach((header) => {
            supabaseResponse.headers.append('set-cookie', header);
          });
        },
      },
    });

    // IMPORTANT: Avoid writing any logic between createServerClient and
    // supabase.auth.getClaims(). A simple mistake could make it very hard to debug
    // issues with users being randomly logged out.

    const { data } = await supabase.auth.getClaims();
    let claims = data?.claims || null;

    // The sanitizer already drops an ended session by the id inside its token.
    // Check the verified claims too, so the decision rests on the signature.
    if (
      isEndedSession(
        readEndedSessions(request.cookies.getAll()),
        toSessionIdentity(claims)
      )
    ) {
      claims = null;
      const names = request.cookies
        .getAll()
        .map(({ name }) => name)
        .filter((name) =>
          isSupabaseAuthCookieNameForUrls(name, authCookieUrls)
        );
      for (const name of names) request.cookies.set(name, '');
      supabaseResponse = NextResponse.next({ request });
      for (const name of names)
        supabaseResponse.cookies.set(name, '', {
          ...mirrorCookieOptions,
          maxAge: 0,
        });
    }

    getHostOnlyCookieClearHeadersForNames(
      possibleHostOnlyAuthCookieNames,
      cookieOptions
    ).forEach((header) => {
      supabaseResponse.headers.append('set-cookie', header);
    });
    getHostOnlyCookieClearHeadersForNames(
      nonCanonicalAuthCookieNames,
      cookieOptions
    ).forEach((header) => {
      supabaseResponse.headers.append('set-cookie', header);
    });

    // IMPORTANT: You *must* return the supabaseResponse object as it is. If you're
    // creating a new response object with NextResponse.next() make sure to:
    // 1. Pass the request in it, like so:
    //    const myNewResponse = NextResponse.next({ request })
    // 2. Copy over the cookies, like so:
    //    myNewResponse.cookies.setAll(supabaseResponse.cookies.getAll())
    // 3. Change the myNewResponse object to fit your needs, but avoid changing
    //    the cookies!
    // 4. Finally:
    //    return myNewResponse
    // If this is not done, you may be causing the browser and server to go out
    // of sync and terminate the user's session prematurely!

    return {
      res: supabaseResponse,
      claims,
    };
  } catch (error) {
    console.error('Error updating session:', error);
    return {
      res: NextResponse.next({ request }),
      claims: null,
    };
  }
}
