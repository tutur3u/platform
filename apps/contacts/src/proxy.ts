import { match } from '@formatjs/intl-localematcher';
import {
  getCanonicalLocaleCookieOptions,
  withCanonicalLocaleCookie,
} from '@tuturuuu/auth/locale-cookie';
import {
  clearSupabaseAuthCookies,
  hasSupportedSupabaseAuthCookie,
  hasWebAppSessionTokenFromRequest,
} from '@tuturuuu/auth/app-session';
import {
  appSessionFailureResponse,
  consumeVerifyTokenRequest,
  getRequestHeadersWithResponseCookies,
  preserveMfaRecoveryCookies,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from '@tuturuuu/auth/proxy';
import {
  OUTSIDE_APP_LOCATION_HEADER,
  prefixBase,
} from '@tuturuuu/start-bridge/base-path';
import { isPublicBuildInfoRequest } from '@tuturuuu/utils/build-info-route';
import {
  guardApiProxyRequest,
  hasAuthenticatedBearerToken,
} from '@tuturuuu/utils/api-proxy-guard';
import Negotiator from 'negotiator';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import createIntlMiddleware from 'next-intl/middleware';
import { BASE_URL, LOCALE_COOKIE_NAME, WEB_APP_URL } from './constants/common';
import {
  defaultLocale,
  type Locale,
  routing,
  supportedLocales,
} from './i18n/routing';
import { isContactsOwnedWorkspaceRoute } from './lib/workspace-route-ownership';

const intlMiddleware = createIntlMiddleware(routing);
const LOCAL_AUTH_API_PREFIX = '/api/auth/';
const LOCALE_COOKIE_OPTIONS = {
  maxAge: 365 * 24 * 60 * 60,
  path: '/',
  sameSite: 'lax',
} as const;
const LOCALE_COOKIE_ORIGINS = {
  canonicalOrigins: [BASE_URL],
  webAppUrl: WEB_APP_URL,
};

function setLocaleCookie(
  response: NextResponse,
  request: NextRequest,
  locale: string
) {
  response.cookies.set(
    LOCALE_COOKIE_NAME,
    locale,
    getCanonicalLocaleCookieOptions(
      request,
      LOCALE_COOKIE_ORIGINS,
      LOCALE_COOKIE_OPTIONS
    )
  );
}

function getPreferredLocale(request: NextRequest): Locale {
  const cookieLocale = request.cookies.get(LOCALE_COOKIE_NAME)?.value;
  if (cookieLocale && supportedLocales.includes(cookieLocale as Locale)) {
    return cookieLocale as Locale;
  }

  const headers = {
    'accept-language': request.headers.get('accept-language') ?? defaultLocale,
  };
  const languages = new Negotiator({ headers })
    .languages()
    .flatMap((language) => {
      if (!language || language === '*') {
        return [];
      }

      try {
        const [canonicalLocale] = Intl.getCanonicalLocales(language);

        return canonicalLocale ? [canonicalLocale] : [];
      } catch {
        return [];
      }
    });

  try {
    const matchedLocale = match(
      languages.length > 0 ? languages : [defaultLocale],
      supportedLocales,
      defaultLocale
    );

    return supportedLocales.includes(matchedLocale as Locale)
      ? (matchedLocale as Locale)
      : defaultLocale;
  } catch {
    return defaultLocale;
  }
}

function stripLocale(pathname: string) {
  const segments = pathname.split('/').filter(Boolean);
  const firstSegment = segments[0];
  const hasLocale =
    firstSegment && supportedLocales.includes(firstSegment as Locale);
  return `/${segments.slice(hasLocale ? 1 : 0).join('/')}`;
}

function getPathLocale(pathname: string) {
  const [firstSegment] = pathname.split('/').filter(Boolean);
  return firstSegment && supportedLocales.includes(firstSegment as Locale)
    ? (firstSegment as Locale)
    : null;
}

/**
 * Contacts only ships a subset of the `/[wsId]` dashboard surface; every other
 * workspace route is still owned by apps/web. Redirect those to web instead of
 * returning a 404.
 *
 * This MUST live in the middleware rather than a `[wsId]/[...catchAll]` page.
 * A catch-all page route also matches `/api/v1/...` as locale="api", wsId="v1",
 * and — because Next checks `fallback` rewrites only AFTER dynamic routes — it
 * would shadow the `/api/:path*` → web proxy and break every proxied API call.
 * The middleware handles `/api` in an earlier branch, so it is never affected.
 */
const CONTACTS_NON_WORKSPACE_SEGMENTS = new Set([
  'dashboard',
  'login',
  'verify-token',
]);

function getNonMigratedWorkspaceRedirect(request: NextRequest) {
  const segments = stripLocale(request.nextUrl.pathname)
    .split('/')
    .filter(Boolean);

  const wsId = segments[0];
  if (!wsId || CONTACTS_NON_WORKSPACE_SEGMENTS.has(wsId)) return null;

  const subSegments = segments.slice(1);
  if (isContactsOwnedWorkspaceRoute(subSegments)) return null;

  return redirectToWeb(
    request,
    `/${segments.join('/')}${request.nextUrl.search}`
  );
}

function redirectToWeb(request: NextRequest, path: string) {
  const web = new URL(WEB_APP_URL);
  const url = new URL(path, web);
  if (url.origin !== web.origin) {
    return new NextResponse('Invalid workspace path', { status: 400 });
  }
  const response = NextResponse.redirect(url);
  if (request.nextUrl.basePath && url.origin === request.nextUrl.origin) {
    response.headers.set(OUTSIDE_APP_LOCATION_HEADER, url.href);
  }
  return response;
}

function getNextValue(request: NextRequest) {
  const unlocalizedPath = stripLocale(request.nextUrl.pathname);
  if (unlocalizedPath === '/') return null;

  return `${request.nextUrl.pathname}${request.nextUrl.search}`;
}

function getCanonicalPublicRedirect(request: NextRequest) {
  const unlocalizedPath = stripLocale(request.nextUrl.pathname);

  if (unlocalizedPath !== '/') return null;

  const url = new URL(request.url);
  let changed = false;

  if (url.searchParams.get('next') === '/') {
    url.searchParams.delete('next');
    changed = true;
  }

  return changed ? NextResponse.redirect(url) : null;
}

function getCanonicalLocaleRedirect(request: NextRequest) {
  const pathLocale = getPathLocale(request.nextUrl.pathname);
  if (!pathLocale) return null;

  const url = new URL(request.url);
  url.pathname = prefixBase(
    stripLocale(request.nextUrl.pathname),
    request.nextUrl.basePath
  );

  const response = NextResponse.redirect(url);
  setLocaleCookie(response, request, pathLocale);
  return response;
}

function getSharedUserProfileRedirect(request: NextRequest) {
  const unlocalizedPath = stripLocale(request.nextUrl.pathname);
  if (!unlocalizedPath.startsWith('/shared/user-profile/')) return null;

  return redirectToWeb(request, `${unlocalizedPath}${request.nextUrl.search}`);
}

function shouldForwardTopicAnnouncementRequest(
  pathname: string,
  method: string
) {
  const match = pathname.match(
    /^\/api\/v1\/workspaces\/[^/]+\/topic-announcements(?:\/(.*))?$/u
  );
  if (!match) return false;
  const subroute = match[1]?.replace(/\/$/u, '');
  if (!subroute) return method !== 'GET' && method !== 'HEAD';
  return !(subroute === 'preview' && method === 'POST');
}

async function handleProxy(request: NextRequest): Promise<NextResponse> {
  if (request.nextUrl.pathname.startsWith('//')) {
    return new NextResponse('Invalid workspace path', { status: 400 });
  }

  if (request.nextUrl.pathname.startsWith('/api')) {
    const isLocalAuthApi = request.nextUrl.pathname.startsWith(
      LOCAL_AUTH_API_PREFIX
    );
    // The public build stamp carries no ambient identity and skips refresh.
    const isBuildInfoRead = isPublicBuildInfoRequest(request);
    if (isBuildInfoRead) {
      for (const cookie of request.cookies.getAll())
        request.cookies.delete(cookie.name);
      request.headers.delete('cookie');
      request.headers.delete('authorization');
    }
    const hasBearerApiSession = hasAuthenticatedBearerToken(request.headers);
    const appSessionRefresh =
      isLocalAuthApi || isBuildInfoRead || hasBearerApiSession
        ? null
        : await refreshAppSessionForRequest(request, {
            sessionMode: 'supabase-first',
            targetApp: 'contacts',
          });

    if (appSessionRefresh && !appSessionRefresh.ok) {
      return appSessionFailureResponse(
        request,
        appSessionRefresh.error,
        appSessionRefresh.response
      );
    }

    const guardResponse = await guardApiProxyRequest(request, {
      prefixBase: 'proxy:contacts:api',
    });
    if (guardResponse) {
      if (appSessionRefresh) {
        propagateAuthCookies(appSessionRefresh.response, guardResponse);
      }
      return preserveMfaRecoveryCookies(request, guardResponse);
    }

    if (
      request.method === 'POST' &&
      /^\/api\/v1\/workspaces\/[^/]+\/users\/links\/repair$/u.test(
        request.nextUrl.pathname
      )
    ) {
      const origin = request.headers.get('origin');
      if (origin !== request.nextUrl.origin) {
        return preserveMfaRecoveryCookies(
          request,
          NextResponse.json({ outcome: 'forbidden' }, { status: 403 })
        );
      }
      const destination = new URL(request.nextUrl.pathname, WEB_APP_URL);
      const requestHeaders = appSessionRefresh
        ? getRequestHeadersWithResponseCookies(
            request,
            appSessionRefresh.response
          )
        : new Headers(request.headers);
      requestHeaders.set('origin', destination.origin);
      const response = NextResponse.rewrite(destination, {
        request: { headers: requestHeaders },
      });
      if (appSessionRefresh)
        propagateAuthCookies(appSessionRefresh.response, response);
      return preserveMfaRecoveryCookies(
        request,
        clearSupabaseAuthCookies(request, response)
      );
    }

    // Only collection reads and preview POST are local; Web owns the rest.
    if (
      shouldForwardTopicAnnouncementRequest(
        request.nextUrl.pathname,
        request.method
      )
    ) {
      const response = NextResponse.rewrite(
        new URL(
          `${request.nextUrl.pathname}${request.nextUrl.search}`,
          WEB_APP_URL
        )
      );
      if (appSessionRefresh)
        propagateAuthCookies(appSessionRefresh.response, response);
      return preserveMfaRecoveryCookies(
        request,
        clearSupabaseAuthCookies(request, response)
      );
    }

    // Forward the stripped headers: Next ignores in-place request edits.
    if (isBuildInfoRead)
      return NextResponse.next({ request: { headers: request.headers } });

    return (
      appSessionRefresh?.response ??
      clearSupabaseAuthCookies(request, NextResponse.next())
    );
  }

  const canonicalLocaleRedirect = getCanonicalLocaleRedirect(request);
  if (canonicalLocaleRedirect) {
    return clearSupabaseAuthCookies(request, canonicalLocaleRedirect);
  }

  const canonicalPublicRedirect = getCanonicalPublicRedirect(request);
  if (canonicalPublicRedirect) {
    return clearSupabaseAuthCookies(request, canonicalPublicRedirect);
  }

  const sharedUserProfileRedirect = getSharedUserProfileRedirect(request);
  if (sharedUserProfileRedirect) {
    return clearSupabaseAuthCookies(request, sharedUserProfileRedirect);
  }

  const verifyTokenResponse = await consumeVerifyTokenRequest(request, {
    locales: supportedLocales,
  });
  if (verifyTokenResponse) {
    return verifyTokenResponse;
  }

  const unlocalizedPath = stripLocale(request.nextUrl.pathname);
  const isPublicPath =
    unlocalizedPath === '/' ||
    unlocalizedPath.startsWith('/login') ||
    unlocalizedPath.startsWith('/verify-token');

  if (!isPublicPath) {
    const appSessionRefresh = await refreshAppSessionForRequest(request, {
      requireWebAppSession: true,
      sessionMode: 'supabase-first',
      targetApp: 'contacts',
    });
    if (
      !appSessionRefresh.ok &&
      (appSessionRefresh.error === 'App session refresh unavailable' ||
        appSessionRefresh.error === 'MFA required' ||
        appSessionRefresh.error === 'Account assurance unavailable')
    ) {
      return appSessionFailureResponse(
        request,
        appSessionRefresh.error,
        appSessionRefresh.response,
        LOCALE_COOKIE_ORIGINS
      );
    }
    const requestWithRefresh = {
      headers: appSessionRefresh.ok
        ? (appSessionRefresh.requestHeaders ?? request.headers)
        : request.headers,
    };
    const appSession = appSessionRefresh.ok ? appSessionRefresh.claims : null;
    const hasWebAppSession =
      hasWebAppSessionTokenFromRequest(requestWithRefresh);
    const hasSupabaseSession =
      hasSupportedSupabaseAuthCookie(requestWithRefresh);
    const hasSatelliteSession = Boolean(
      appSession && (hasWebAppSession || hasSupabaseSession)
    );

    if (!hasSatelliteSession) {
      const url = new URL(
        prefixBase('/login', request.nextUrl.basePath),
        request.url
      );
      const next = getNextValue(request);

      if (next) url.searchParams.set('next', next);

      return clearSupabaseAuthCookies(request, NextResponse.redirect(url));
    }

    const nonMigratedRedirect = getNonMigratedWorkspaceRedirect(request);
    if (nonMigratedRedirect) {
      if (appSessionRefresh.ok) {
        propagateAuthCookies(appSessionRefresh.response, nonMigratedRedirect);
      }
      return clearSupabaseAuthCookies(request, nonMigratedRedirect);
    }

    const response = intlMiddleware(request);
    setLocaleCookie(response, request, getPreferredLocale(request));
    if (appSessionRefresh.ok) {
      propagateAuthCookies(appSessionRefresh.response, response);
    }
    return clearSupabaseAuthCookies(request, response);
  }

  const response = intlMiddleware(request);
  setLocaleCookie(response, request, getPreferredLocale(request));
  return clearSupabaseAuthCookies(request, response);
}

export const proxy = withCanonicalLocaleCookie(
  handleProxy,
  LOCALE_COOKIE_ORIGINS
);

export const config = {
  matcher: ['/((?!_next(?:/|$)|[^/]+\\.[^/]+$).*)'],
};
