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
import { guardBrowserApiSession } from '@tuturuuu/utils/required-mfa-api-session';
import { setResponseCookies } from '@tuturuuu/utils/response-cookies';
import { createFramablePathMatcher } from '@tuturuuu/utils/framable-paths';
import type { NextRequest } from '@tuturuuu/start-bridge/next/server';
import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import createIntlMiddleware from 'next-intl/middleware';
import { BASE_URL, LOCALE_COOKIE_NAME, WEB_APP_URL } from './constants/common';
import { type Locale, routing, supportedLocales } from './i18n/routing';
import { createAiPublicUrl } from './lib/ai-public-url';
import { signedOutMountRootRedirect } from './lib/mounted-marketing-redirect';

const intlMiddleware = createIntlMiddleware(routing);
const LOCAL_AUTH_API_PATHS = new Set([
  '/api/auth/logout',
  '/api/auth/refresh-app-session',
  '/api/auth/verify-app-token',
]);
// Published WebGL builds: central serves them without a session and checks
// workspace access itself for unpublished ones, so the satellite passes them
// through with their cookies untouched, behind the API abuse guard only.
const isPublicWebglAssetPath = createFramablePathMatcher();
const LOCALE_COOKIE_OPTIONS = {
  maxAge: 365 * 24 * 60 * 60,
  path: '/',
  sameSite: 'lax',
} as const;
const LOCALE_COOKIE_ORIGINS = {
  canonicalOrigins: [BASE_URL],
  webAppUrl: WEB_APP_URL,
};

function stripLocale(pathname: string) {
  const segments = pathname.split('/').filter(Boolean);
  const firstSegment = segments[0];
  const hasLocale =
    firstSegment && supportedLocales.includes(firstSegment as Locale);
  return `/${segments.slice(hasLocale ? 1 : 0).join('/')}`;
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

function getCanonicalLocaleRedirect(request: NextRequest) {
  const [firstSegment] = request.nextUrl.pathname.split('/').filter(Boolean);
  if (!firstSegment || !supportedLocales.includes(firstSegment as Locale)) {
    return null;
  }

  const url = createAiPublicUrl(
    `${stripLocale(request.nextUrl.pathname)}${request.nextUrl.search}`,
    request
  );
  const response = NextResponse.redirect(url);
  setLocaleCookie(response, request, firstSegment);
  return response;
}

const mountedAuth = createMountedAppAuth({ targetApp: 'ai' });

async function handleProxy(request: NextRequest): Promise<NextResponse> {
  const mounted = mountedAuth.isMounted(request);
  // Public AI endpoints authenticate exclusively with hash-only ttr_ai_ keys
  // or scoped, registered external-app tokens. They never inherit or refresh a
  // human browser session, so cookies go no further than here. They still pass
  // the shared API abuse guard before credential verification and
  // workspace-level rate enforcement.
  if (request.nextUrl.pathname.startsWith('/v1/')) {
    for (const cookie of request.cookies.getAll())
      request.cookies.delete(cookie.name);
    request.headers.delete('cookie');
    return (
      (await guardApiProxyRequest(request, {
        prefixBase: 'proxy:ai:public',
        skipContentValidation: true,
      })) ?? NextResponse.next({ request: { headers: request.headers } })
    );
  }

  if (request.nextUrl.pathname.startsWith('/api')) {
    if (
      (request.method === 'GET' || request.method === 'HEAD') &&
      isPublicWebglAssetPath(request.nextUrl.pathname)
    ) {
      return guardBrowserApiSession(request, () =>
        guardApiProxyRequest(request, { prefixBase: 'proxy:ai:api' })
      );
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
    const isLocalAuthApi = LOCAL_AUTH_API_PATHS.has(request.nextUrl.pathname);
    const appSessionRefresh =
      isLocalAuthApi || isBuildInfoRead
        ? null
        : mounted
          ? await mountedAuth.resolveSession(request)
          : await refreshAppSessionForRequest(request, {
              sessionMode: 'supabase-first',
              targetApp: 'ai',
            });

    if (appSessionRefresh && !appSessionRefresh.ok) {
      return appSessionFailureResponse(
        request,
        appSessionRefresh.error,
        appSessionRefresh.response
      );
    }

    const guardResponse = await guardApiProxyRequest(request, {
      prefixBase: 'proxy:ai:api',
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

  if (mounted) {
    const marketing = signedOutMountRootRedirect(request);
    if (marketing) return marketing;
    if (stripLocale(request.nextUrl.pathname) !== '/auth-error') {
      const auth = await mountedAuth.auth(request);
      if (auth.status >= 400 || auth.headers.has('location')) return auth;
      const canonical = getCanonicalLocaleRedirect(request);
      const response = canonical ?? intlMiddleware(request);
      propagateAuthCookies(auth, response);
      return response;
    }
    return getCanonicalLocaleRedirect(request) ?? intlMiddleware(request);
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
  const isPublicPath =
    unlocalizedPath.startsWith('/auth-error') ||
    unlocalizedPath.startsWith('/login') ||
    unlocalizedPath.startsWith('/verify-token');

  if (isPublicPath) {
    return clearSupabaseAuthCookies(request, intlMiddleware(request));
  }

  const appSessionRefresh = await refreshAppSessionForRequest(request, {
    requireWebAppSession: true,
    sessionMode: 'supabase-first',
    targetApp: 'ai',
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
  const hasSatelliteSession = Boolean(
    appSession &&
    (hasWebAppSessionTokenFromRequest(requestWithRefresh) ||
      hasSupportedSupabaseAuthCookie(requestWithRefresh))
  );

  if (!hasSatelliteSession) {
    const url = createAiPublicUrl('/login', request);
    if (unlocalizedPath !== '/') {
      url.searchParams.set(
        'next',
        `${request.nextUrl.pathname}${request.nextUrl.search}`
      );
    }
    return clearSupabaseAuthCookies(request, NextResponse.redirect(url));
  }

  const response = intlMiddleware(request);
  if (appSessionRefresh.ok) {
    propagateAuthCookies(appSessionRefresh.response, response);
  }
  return clearSupabaseAuthCookies(request, response);
}

const localeProxy = withCanonicalLocaleCookie(
  handleProxy,
  LOCALE_COOKIE_ORIGINS
);

export const config = {
  matcher: ['/((?!_next(?:/|$)|[^/]+\\.[^/]+$).*)'],
};

export async function proxy(request: NextRequest) {
  const response = await localeProxy(request);
  const cookie = response.cookies.get(LOCALE_COOKIE_NAME);
  return cookie
    ? setResponseCookies(response, [{ ...cookie, domain: undefined }])
    : response;
}
