import { createServerClient } from '@supabase/ssr';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import type { Database } from '@tuturuuu/types';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { resolveTrustedForwardedHost } from '../forwarded-host';
import {
  encodeAccessOnlySession,
  getMalformedSupabaseAuthCookieNames,
  getNonCanonicalSupabaseAuthCookieNames,
  getSupabaseAuthCookieNames,
  isSupabaseAuthCookieNameForUrls,
  readStoredSupabaseSession,
  sanitizeSupabaseAuthCookies,
} from './auth-cookie-sanitizer';
import {
  checkEnvVariables,
  getHostOnlyCookieClearHeaders,
  getHostOnlyCookieClearHeadersForNames,
  getSupabaseAuthCookieUrls,
  getSupabaseAuthStorageKey,
  getSupabaseCookieOptions,
  type SupabaseCookie,
} from './common';
import {
  isEndedSession,
  readEndedSessions,
  toSessionIdentity,
} from './ended-sessions';
import {
  isSessionRenewalDue,
  shouldRenewSessionEarly,
} from './session-renewal';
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
    // While the client loads the session, removing it waits for the reason.
    let loading = true;
    const removals: SupabaseCookie[][] = [];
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
          if (loading && cookiesToSet.every(({ value }) => !value)) {
            removals.push(cookiesToSet);
            return;
          }
          saveCookies(cookiesToSet);
        },
      },
    });
    function saveCookies(cookiesToSet: SupabaseCookie[]) {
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
    }

    // IMPORTANT: Avoid writing any logic between createServerClient and
    // supabase.auth.getClaims(). A simple mistake could make it very hard to debug
    // issues with users being randomly logged out.

    // The handler opens its own client on these cookies. Renewing a session
    // that ends soon here keeps it the one the proxy checked. `getClaims` below
    // already renews a session that is closer to its end.
    const storedSession = () =>
      readStoredSupabaseSession(request.cookies.getAll(), authCookieUrls);
    const renewedEarly = shouldRenewSessionEarly(storedSession())
      ? await supabase.auth.refreshSession()
      : null;
    const { data, error: loadError } = await supabase.auth.getClaims();
    let claims = data?.claims || null;
    // A rate limit says nothing about the session: the browser keeps it, and
    // this request is answered with "try again".
    const rateLimited = loadError?.status === 429;
    loading = false;
    if (!rateLimited) removals.forEach(saveCookies);

    // When the auth server refuses the refresh token itself, the access token
    // still works until it ends. The handler then gets the session without the
    // refresh token, so that it uses the access token the proxy checked. The
    // client answers a second call for the same token from memory.
    const unrenewed = storedSession();
    if (!rateLimited && unrenewed && isSessionRenewalDue(unrenewed)) {
      const { error } = renewedEarly ?? (await supabase.auth.refreshSession());
      if (error && !isAuthRetryableFetchError(error)) {
        const names = getSupabaseAuthCookieNames(
          request.headers.get('cookie'),
          authCookieUrls
        );
        for (const name of names) request.cookies.delete(name);
        request.cookies.set(
          getSupabaseAuthStorageKey(authCookieUrls[0] ?? url),
          encodeAccessOnlySession(unrenewed)
        );
        const cookies = supabaseResponse.headers.getSetCookie();
        supabaseResponse = NextResponse.next({ request });
        for (const cookie of cookies)
          supabaseResponse.headers.append('set-cookie', cookie);
      }
    }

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
