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
  createMountedAppAuth,
  preserveMfaRecoveryCookies,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from '@tuturuuu/auth/proxy';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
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

function getLoginPath() {
  return '/login';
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

  const url = request.nextUrl.clone();
  url.pathname = stripLocale(request.nextUrl.pathname);

  const response = NextResponse.redirect(url);
  setLocaleCookie(response, request, pathLocale);
  return response;
}

const mountedAuth = createMountedAppAuth({ targetApp: 'pay' });

async function handleProxy(request: NextRequest): Promise<NextResponse> {
  const mounted = mountedAuth.isMounted(request);
  if (request.nextUrl.pathname.startsWith('/api')) {
    const isLocalAuthApi = request.nextUrl.pathname.startsWith(
      LOCAL_AUTH_API_PREFIX
    );
    const isBuildInfoRead =
      request.nextUrl.pathname === '/api/build-info' &&
      (request.method === 'GET' || request.method === 'HEAD');
    if (isBuildInfoRead) {
      for (const cookie of request.cookies.getAll())
        request.cookies.delete(cookie.name);
      request.headers.delete('cookie');
      request.headers.delete('authorization');
    }
    // Machine endpoints authenticate in their handlers: Polar signatures or the
    // cron bearer secret. A browser session would reject legitimate deliveries.
    const isMachineApi =
      (request.method === 'POST' &&
        request.nextUrl.pathname === '/api/payment/webhooks') ||
      (request.method === 'GET' &&
        [
          '/api/cron/payment/products',
          '/api/cron/payment/subscriptions',
          '/api/cron/payment/orders',
        ].includes(request.nextUrl.pathname));
    const appSessionRefresh =
      isLocalAuthApi || isMachineApi || isBuildInfoRead
        ? null
        : mounted
          ? await mountedAuth.resolveSession(request)
          : await refreshAppSessionForRequest(request, {
              sessionMode: 'supabase-first',
              targetApp: 'pay',
            });

    if (appSessionRefresh && !appSessionRefresh.ok) {
      return appSessionFailureResponse(
        request,
        appSessionRefresh.error,
        appSessionRefresh.response
      );
    }

    const guardResponse = await guardApiProxyRequest(request, {
      prefixBase: 'proxy:pay:api',
    });
    if (guardResponse) {
      if (appSessionRefresh) {
        propagateAuthCookies(appSessionRefresh.response, guardResponse);
      }
      return preserveMfaRecoveryCookies(request, guardResponse);
    }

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

  if (mounted) {
    const path = stripLocale(request.nextUrl.pathname);
    if (path.startsWith('/login') || path === '/')
      return intlMiddleware(request);
    const auth = await mountedAuth.auth(request);
    if (auth.status >= 400 || auth.headers.has('location')) return auth;
    const response = intlMiddleware(request);
    setLocaleCookie(response, request, getPreferredLocale(request));
    propagateAuthCookies(auth, response);
    return response;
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
      targetApp: 'pay',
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
      const url = new URL(getLoginPath(), request.url);
      const next = getNextValue(request);

      if (next) url.searchParams.set('next', next);

      return clearSupabaseAuthCookies(request, NextResponse.redirect(url));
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
