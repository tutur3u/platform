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
  getCanonicalLocaleCookieOptions,
  withCanonicalLocaleCookie,
} from '@tuturuuu/auth/locale-cookie';
import {
  appSessionFailureResponse,
  consumeVerifyTokenRequest,
  preserveMfaRecoveryCookies,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from '@tuturuuu/auth/proxy';
import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import type { NextRequest } from '@tuturuuu/start-bridge/next/server';
import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import { isMountedLogoutPath } from '@tuturuuu/start-bridge/start/mounted-session-guard';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import { createFramablePathMatcher } from '@tuturuuu/utils/framable-paths';
import createIntlMiddleware from 'next-intl/middleware';
import { BASE_URL, LOCALE_COOKIE_NAME, WEB_APP_URL } from './constants/common';
import { type Locale, routing, supportedLocales } from './i18n/routing';
import {
  applyForwardedRequestHeaders,
  applyMountedForwardPolicy,
  isolateMountedRequestInPlace,
} from './proxy-mount-isolation';

const intlMiddleware = createIntlMiddleware(routing);
const LOCAL_AUTH_API_PREFIX = '/api/auth/';
const INVENTORY_API_PREFIX = '/api/v1/inventory/';
const LOCALE_COOKIE_OPTIONS = {
  maxAge: 365 * 24 * 60 * 60,
  path: '/',
  sameSite: 'lax',
} as const;
const LOCALE_COOKIE_ORIGINS = {
  canonicalOrigins: [BASE_URL],
  webAppUrl: WEB_APP_URL,
};
const PUBLIC_STOREFRONT_API_PATTERN =
  /^\/api\/v1\/inventory\/storefronts\/[^/]+\/?$/u;
const PUBLIC_STOREFRONT_ANALYTICS_API_PATTERN =
  /^\/api\/v1\/inventory\/storefronts\/[^/]+\/analytics\/events\/?$/u;
const PUBLIC_ORDER_API_PATTERN = /^\/api\/v1\/inventory\/orders\/[^/]+\/?$/u;
const PUBLIC_SQUARE_WEBHOOK_API_PATTERN =
  /^\/api\/v1\/inventory\/square\/webhook(?:\/[^/]+)?\/?$/u;
const PUBLIC_SQUARE_POS_CALLBACK_API_PATTERN =
  /^\/api\/v1\/inventory\/square\/pos\/callback\/?$/u;
// Published WebGL builds: central serves them without a session and checks
// workspace access itself for unpublished ones, so the satellite passes them
// through with their cookies untouched, behind the API abuse guard only.
const isPublicWebglAssetPath = createFramablePathMatcher();

function isPublicWebglAssetRequest(request: NextRequest) {
  return (
    (request.method === 'GET' || request.method === 'HEAD') &&
    isPublicWebglAssetPath(request.nextUrl.pathname)
  );
}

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
  if (unlocalizedPath === '/') return '/demo';

  return `${request.nextUrl.pathname}${request.nextUrl.search}`;
}

function isPublicStorefrontPath(unlocalizedPath: string) {
  if (unlocalizedPath === '/') return true;
  if (unlocalizedPath === '/orders') return false;
  if (
    unlocalizedPath.startsWith('/login') ||
    unlocalizedPath.startsWith('/verify-token')
  ) {
    return true;
  }

  const segments = unlocalizedPath.split('/').filter(Boolean);

  if (segments[0] === 'store') {
    const [, , childPath, publicToken] = segments;
    if (childPath === 'checkout') return false;
    if (childPath === 'orders' && !publicToken) return false;
    return true;
  }

  const [, childPath, publicToken] = segments;
  if (childPath === 'checkout') return false;
  if (childPath === 'orders' && !publicToken) return false;

  return true;
}

function getCanonicalLocaleRedirect(request: NextRequest) {
  const pathLocale = getPathLocale(request.nextUrl.pathname);
  if (!pathLocale) return null;

  const url = new URL(request.nextUrl.href);
  url.pathname = withAppBase(
    stripLocale(request.nextUrl.pathname),
    request.nextUrl.basePath
  );

  const response = NextResponse.redirect(url);
  setLocaleCookie(response, request, pathLocale);
  return response;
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

function isPublicStorefrontApiRequest(request: NextRequest) {
  const method = request.method.toUpperCase();
  const pathname = request.nextUrl.pathname;

  if (method === 'GET' && PUBLIC_STOREFRONT_API_PATTERN.test(pathname)) {
    return true;
  }

  if (
    method === 'POST' &&
    PUBLIC_STOREFRONT_ANALYTICS_API_PATTERN.test(pathname)
  ) {
    return true;
  }

  if (method === 'POST' && PUBLIC_SQUARE_WEBHOOK_API_PATTERN.test(pathname)) {
    return true;
  }

  if (
    (method === 'GET' || method === 'POST') &&
    PUBLIC_SQUARE_POS_CALLBACK_API_PATTERN.test(pathname)
  ) {
    return true;
  }

  return method === 'GET' && PUBLIC_ORDER_API_PATTERN.test(pathname);
}

async function handleProxy(request: NextRequest): Promise<NextResponse> {
  const mounted = Boolean(request.nextUrl.basePath);
  const centralLogout =
    mounted && isMountedLogoutPath(request.nextUrl.pathname);
  const isInventoryApi =
    request.nextUrl.pathname.startsWith(INVENTORY_API_PREFIX);

  if (mounted && !centralLogout) {
    isolateMountedRequestInPlace(request);
    if (isInventoryApi) request.headers.delete('authorization');
  }

  if (request.nextUrl.pathname.startsWith('/api')) {
    if (isPublicWebglAssetRequest(request)) {
      const guarded = await guardApiProxyRequest(request, {
        prefixBase: 'proxy:storefront:api',
      });
      if (guarded) return guarded;
      const response = NextResponse.next();
      return mounted && !centralLogout
        ? applyForwardedRequestHeaders(response, request.headers)
        : response;
    }
    const isBuildInfoRead =
      request.nextUrl.pathname === '/api/build-info' &&
      (request.method === 'GET' || request.method === 'HEAD');
    if (isBuildInfoRead) {
      for (const cookie of request.cookies.getAll())
        request.cookies.delete(cookie.name);
      request.headers.delete('cookie');
      request.headers.delete('authorization');
    }
    const isLocalAuthApi = request.nextUrl.pathname.startsWith(
      LOCAL_AUTH_API_PREFIX
    );
    const isPublicStorefrontApi = isPublicStorefrontApiRequest(request);
    const shouldRefreshAppSession =
      !isLocalAuthApi &&
      !isBuildInfoRead &&
      (!isPublicStorefrontApi || hasApiSessionCredentials(request));
    const appSessionRefresh = shouldRefreshAppSession
      ? await refreshAppSessionForRequest(request, {
          sessionMode: 'supabase-first',
          targetApp: 'storefront',
        })
      : null;

    if (appSessionRefresh && !appSessionRefresh.ok) {
      if (!isPublicStorefrontApi) {
        return appSessionFailureResponse(
          request,
          appSessionRefresh.error,
          appSessionRefresh.response
        );
      }
    }

    const guardResponse = await guardApiProxyRequest(request, {
      prefixBase: 'proxy:storefront:api',
    });

    if (guardResponse) {
      if (appSessionRefresh?.ok) {
        propagateAuthCookies(appSessionRefresh.response, guardResponse);
      }
      return preserveMfaRecoveryCookies(request, guardResponse);
    }

    if (isBuildInfoRead)
      return NextResponse.next({ request: { headers: request.headers } });

    const apiResponse = appSessionRefresh?.ok
      ? appSessionRefresh.response
      : clearSupabaseAuthCookies(request, NextResponse.next());

    if (mounted && !centralLogout) {
      const sourceHeaders = appSessionRefresh?.ok
        ? (appSessionRefresh.requestHeaders ?? request.headers)
        : request.headers;
      return applyMountedForwardPolicy(apiResponse, sourceHeaders, {
        isInventoryApi,
        hasMintedBearer: Boolean(appSessionRefresh?.ok),
      });
    }

    return apiResponse;
  }

  const canonicalLocaleRedirect = getCanonicalLocaleRedirect(request);
  if (canonicalLocaleRedirect) {
    return clearSupabaseAuthCookies(request, canonicalLocaleRedirect);
  }

  const verifyTokenResponse = await consumeVerifyTokenRequest(request, {
    locales: supportedLocales,
  });
  if (verifyTokenResponse) return verifyTokenResponse;

  const unlocalizedPath = stripLocale(request.nextUrl.pathname);
  const isPublicPath = isPublicStorefrontPath(unlocalizedPath);

  if (!isPublicPath) {
    const appSessionRefresh = await refreshAppSessionForRequest(request, {
      requireWebAppSession: true,
      sessionMode: 'supabase-first',
      targetApp: 'storefront',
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
        withAppBase('/login', request.nextUrl.basePath),
        request.nextUrl.origin
      );
      url.searchParams.set('next', getNextValue(request));

      return clearSupabaseAuthCookies(request, NextResponse.redirect(url));
    }

    const response = intlMiddleware(request);
    if (appSessionRefresh.ok) {
      propagateAuthCookies(appSessionRefresh.response, response);
    }
    const cleared = clearSupabaseAuthCookies(request, response);
    return mounted && !centralLogout
      ? applyForwardedRequestHeaders(cleared, requestWithRefresh.headers)
      : cleared;
  }

  const publicResponse = clearSupabaseAuthCookies(
    request,
    intlMiddleware(request)
  );
  return mounted && !centralLogout
    ? applyForwardedRequestHeaders(publicResponse, request.headers)
    : publicResponse;
}

export const proxy = withCanonicalLocaleCookie(
  handleProxy,
  LOCALE_COOKIE_ORIGINS
);

export const config = {
  matcher: ['/((?!_next(?:/|$)|[^/]+\\.[^/]+$).*)'],
};
