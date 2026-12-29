import { match } from '@formatjs/intl-localematcher';
import {
  getCanonicalLocaleCookieOptions,
  withCanonicalLocaleCookie,
} from '@tuturuuu/auth/locale-cookie';
import {
  APP_SESSION_COOKIE_NAME,
  APP_SESSION_REFRESH_COOKIE_NAME,
  clearSupabaseAuthCookies,
  hasSupportedSupabaseAuthCookie,
  hasWebAppSessionTokenFromRequest,
  WEB_APP_SESSION_COOKIE_NAME,
  WEB_APP_SESSION_REFRESH_COOKIE_NAME,
} from '@tuturuuu/auth/app-session';
import {
  appSessionFailureResponse,
  consumeVerifyTokenRequest,
  createMountedAppAuth,
  getRequestHeadersWithResponseCookies,
  preserveMfaRecoveryCookies,
  propagateAuthCookies,
  refreshAppSessionForRequest,
  withRequestBasePath,
} from '@tuturuuu/auth/proxy';
import {
  mountedSessionFailureResponse,
  nonExpiringCookieCarrier,
  withoutExpiringCookies,
} from '@tuturuuu/auth/proxy/mounted-failure';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import { isPublicBuildInfoRequest } from '@tuturuuu/utils/build-info-route';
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

import { getLoginRedirect } from './login-redirect';
import {
  beginProfileRequest,
  tagProfileProxyResponse,
} from './profile-proxy-diagnostics';
import { getWorkspaceRouteStatus } from './workspace-route-status';

function isWikiShareExchangePath(pathname: string): boolean {
  let normalized = pathname;
  try {
    normalized = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  return /^\/api\/v1\/wiki\/share\/exchange\/?$/iu.test(
    normalized.replace(/\/+/gu, '/')
  );
}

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

function getNextValue(request: NextRequest) {
  const unlocalizedPath = stripLocale(request.nextUrl.pathname);
  if (unlocalizedPath === '/') return null;

  return `${request.nextUrl.pathname}${request.nextUrl.search}`;
}

function isPublicLettinPath(path: string) {
  return (
    path === '/' ||
    path === '/spaces' ||
    path === '/worlds' ||
    path.startsWith('/worlds/') ||
    path.startsWith('/creators/') ||
    path.startsWith('/login') ||
    path.startsWith('/verify-token')
  );
}
function isPublicLettinApiRequest(request: NextRequest) {
  return (
    (request.method === 'GET' || request.method === 'HEAD') &&
    request.nextUrl.pathname.startsWith('/api/v1/lettin/')
  );
}

function hasCookie(request: NextRequest, name: string) {
  return Boolean(request.cookies.get(name)?.value);
}

function hasApiSessionCredentials(request: NextRequest) {
  return (
    hasSupportedSupabaseAuthCookie(request) ||
    hasWebAppSessionTokenFromRequest(request) ||
    hasCookie(request, APP_SESSION_COOKIE_NAME) ||
    hasCookie(request, WEB_APP_SESSION_COOKIE_NAME) ||
    hasCookie(request, APP_SESSION_REFRESH_COOKIE_NAME) ||
    hasCookie(request, WEB_APP_SESSION_REFRESH_COOKIE_NAME)
  );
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
  url.pathname = withRequestBasePath(
    request,
    stripLocale(request.nextUrl.pathname)
  );

  const response = NextResponse.redirect(url);
  setLocaleCookie(response, request, pathLocale);
  return response;
}

const mountedAuth = createMountedAppAuth({ targetApp: 'lettin' });

function copyMiddlewareRequestOverrides(
  source: NextResponse,
  target: NextResponse,
  verifiedHeaders?: Headers
) {
  const overrideNames = new Set(
    (source.headers.get('x-middleware-override-headers') ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  );
  for (const name of overrideNames) {
    const key = `x-middleware-request-${name}`;
    const value = source.headers.get(key);
    if (value === null) target.headers.delete(key);
    else target.headers.set(key, value);
  }
  if (verifiedHeaders) {
    overrideNames.add('cookie');
    const cookieHeader = verifiedHeaders.get('cookie');
    if (cookieHeader === null) {
      target.headers.delete('x-middleware-request-cookie');
    } else {
      target.headers.set('x-middleware-request-cookie', cookieHeader);
    }
  }
  if (overrideNames.size > 0) {
    target.headers.set(
      'x-middleware-override-headers',
      [...overrideNames].join(',')
    );
  }
}

async function handleProxy(request: NextRequest): Promise<NextResponse> {
  beginProfileRequest(request);
  const mounted = mountedAuth.isMounted(request);
  if (
    mounted &&
    [
      '/api/auth/refresh-app-session',
      '/api/auth/verify-app-token',
      '/api/auth/logout',
    ].includes(request.nextUrl.pathname)
  ) {
    return NextResponse.json(
      { error: 'The shared session is managed by Web' },
      { headers: { 'cache-control': 'no-store' }, status: 409 }
    );
  }

  if (request.nextUrl.pathname.startsWith('/api')) {
    // Public wiki share exchange stays scoped to Web's canonical origin.
    if (isWikiShareExchangePath(request.nextUrl.pathname)) {
      return new NextResponse('Not Found', {
        headers: { 'cache-control': 'private, no-store' },
        status: 404,
      });
    }
    const isBuildInfoRead = isPublicBuildInfoRequest(request);
    if (isBuildInfoRead) {
      for (const cookie of request.cookies.getAll())
        request.cookies.delete(cookie.name);
      request.headers.delete('cookie');
      request.headers.delete('authorization');
    }
    const isLocalAuthApi = request.nextUrl.pathname.startsWith(
      LOCAL_AUTH_API_PREFIX
    );
    const isPublicSharedFormApi = isPublicLettinApiRequest(request);
    const shouldRefreshAppSession =
      !isBuildInfoRead &&
      !isLocalAuthApi &&
      (!isPublicSharedFormApi || hasApiSessionCredentials(request));
    const appSessionRefresh = shouldRefreshAppSession
      ? mounted
        ? await mountedAuth.resolveSession(request)
        : await refreshAppSessionForRequest(request, {
            sessionMode: 'supabase-first',
            targetApp: 'lettin',
          })
      : null;

    if (appSessionRefresh && !appSessionRefresh.ok && !isPublicSharedFormApi) {
      return (
        mounted ? mountedSessionFailureResponse : appSessionFailureResponse
      )(request, appSessionRefresh.error, appSessionRefresh.response);
    }

    const guardResponse = await guardApiProxyRequest(request, {
      prefixBase: 'proxy:lettin:api',
    });
    if (guardResponse) {
      if (appSessionRefresh?.ok) {
        propagateAuthCookies(
          mounted
            ? nonExpiringCookieCarrier(appSessionRefresh.response)
            : appSessionRefresh.response,
          guardResponse
        );
      }
      return mounted
        ? withoutExpiringCookies(guardResponse)
        : preserveMfaRecoveryCookies(request, guardResponse);
    }

    if (isBuildInfoRead) {
      return NextResponse.next({ request: { headers: request.headers } });
    }

    if (mounted) {
      if (appSessionRefresh?.ok) {
        return withoutExpiringCookies(appSessionRefresh.response);
      }
      return NextResponse.next({ request: { headers: request.headers } });
    }

    return appSessionRefresh?.ok
      ? appSessionRefresh.response
      : clearSupabaseAuthCookies(request, NextResponse.next());
  }

  const canonicalLocaleRedirect = getCanonicalLocaleRedirect(request);
  if (canonicalLocaleRedirect) {
    return tagProfileProxyResponse(
      request,
      mounted
        ? canonicalLocaleRedirect
        : clearSupabaseAuthCookies(request, canonicalLocaleRedirect),
      'canonical-locale'
    );
  }

  const canonicalPublicRedirect = getCanonicalPublicRedirect(request);
  if (canonicalPublicRedirect) {
    return tagProfileProxyResponse(
      request,
      mounted
        ? canonicalPublicRedirect
        : clearSupabaseAuthCookies(request, canonicalPublicRedirect),
      'canonical-public'
    );
  }

  const unlocalizedPath = stripLocale(request.nextUrl.pathname);
  if (unlocalizedPath === '/login')
    return tagProfileProxyResponse(
      request,
      await getLoginRedirect(request),
      'login'
    );

  if (mounted) {
    if (unlocalizedPath === '/verify-token') {
      return tagProfileProxyResponse(
        request,
        await mountedAuth.auth(request),
        'verify-token'
      );
    }
    if (!isPublicLettinPath(unlocalizedPath)) {
      const auth = await mountedAuth.auth(request);
      if (auth.status >= 400 || auth.headers.has('location')) {
        return tagProfileProxyResponse(request, auth, 'auth-login');
      }
      const verifiedHeaders = getRequestHeadersWithResponseCookies(
        request,
        auth
      );
      const routeStatus = await getWorkspaceRouteStatus(
        request,
        unlocalizedPath,
        verifiedHeaders,
        getPreferredLocale(request)
      );
      const response = routeStatus ?? intlMiddleware(request);
      setLocaleCookie(response, request, getPreferredLocale(request));
      for (const cookie of nonExpiringCookieCarrier(auth).cookies.getAll()) {
        response.cookies.set(cookie);
      }
      if (!routeStatus) {
        copyMiddlewareRequestOverrides(auth, response, verifiedHeaders);
      }
      return tagProfileProxyResponse(
        request,
        withoutExpiringCookies(response),
        routeStatus ? 'workspace-route-status' : 'intl'
      );
    }
    const response = intlMiddleware(request);
    setLocaleCookie(response, request, getPreferredLocale(request));
    return tagProfileProxyResponse(request, response, 'intl');
  }

  const verifyTokenResponse = await consumeVerifyTokenRequest(request, {
    locales: supportedLocales,
  });
  if (verifyTokenResponse) {
    return tagProfileProxyResponse(
      request,
      verifyTokenResponse,
      'verify-token'
    );
  }

  if (!isPublicLettinPath(unlocalizedPath)) {
    const appSessionRefresh = await refreshAppSessionForRequest(request, {
      requireWebAppSession: true,
      sessionMode: 'supabase-first',
      targetApp: 'lettin',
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
      const url = new URL('/login', request.url);
      const next = getNextValue(request);

      if (next) url.searchParams.set('next', next);

      return tagProfileProxyResponse(
        request,
        clearSupabaseAuthCookies(request, NextResponse.redirect(url)),
        'auth-login'
      );
    }

    const routeStatus = await getWorkspaceRouteStatus(
      request,
      unlocalizedPath,
      requestWithRefresh.headers,
      getPreferredLocale(request)
    );
    const response = routeStatus ?? intlMiddleware(request);
    setLocaleCookie(response, request, getPreferredLocale(request));
    if (appSessionRefresh.ok) {
      propagateAuthCookies(appSessionRefresh.response, response);
    }
    return tagProfileProxyResponse(
      request,
      clearSupabaseAuthCookies(request, response),
      routeStatus ? 'workspace-route-status' : 'intl'
    );
  }

  const response = intlMiddleware(request);
  setLocaleCookie(response, request, getPreferredLocale(request));
  return tagProfileProxyResponse(
    request,
    clearSupabaseAuthCookies(request, response),
    'intl'
  );
}

export const proxy = withCanonicalLocaleCookie(
  handleProxy,
  LOCALE_COOKIE_ORIGINS
);

export const config = {
  matcher: ['/((?!_next(?:/|$)|[^/]+\\.[^/]+$).*)'],
};
