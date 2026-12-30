import { clearSupabaseAuthCookies } from '@tuturuuu/auth/app-session';
import { withCanonicalLocaleCookie } from '@tuturuuu/auth/locale-cookie';
import {
  appSessionFailureResponse,
  consumeVerifyTokenRequest,
  createCentralizedAuthProxy,
  preserveMfaRecoveryCookies,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from '@tuturuuu/auth/proxy';
import { negotiateAcceptLanguage } from '@tuturuuu/satellite/accept-language';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import createIntlMiddleware from 'next-intl/middleware';
import {
  AUTH_CANONICAL_ORIGINS,
  LOCALE_COOKIE_NAME,
  PUBLIC_PATHS,
  TTR_URL,
} from './constants/common';
import { novaLegacyRedirect } from './start-bridge/legacy-redirect.mjs';
import { defaultLocale, type Locale, supportedLocales } from './i18n/routing';
import {
  isMountedNova,
  mountedNovaAuth,
  resolveMountedNovaSession,
} from './lib/mounted-auth';

// Create the centralized auth middleware
// MFA is disabled because satellite apps delegate auth to the web app.
// Sessions here are created via cross-app tokens that already require aal2 on web.
const authProxy = createCentralizedAuthProxy({
  canonicalOrigins: AUTH_CANONICAL_ORIGINS,
  appSession: { sessionMode: 'supabase-first', targetApp: 'nova' },
  webAppUrl: TTR_URL,
  publicPaths: PUBLIC_PATHS,
  skipApiRoutes: true,
  mfa: { enabled: false },
});
const LOCAL_AUTH_API_PREFIX = '/api/auth/';
// The challenge password check needs the signed-in user, like any other API.
const CHALLENGE_API_PREFIX = '/api/auth/challenges/';

async function handleProxy(req: NextRequest): Promise<NextResponse> {
  const mounted = isMountedNova(req);
  const legacy = novaLegacyRedirect(req);
  if (legacy) {
    return new NextResponse(null, {
      status: legacy.status,
      headers: { Location: legacy.headers.get('Location') ?? '' },
    });
  }

  if (req.nextUrl.pathname.startsWith('/api')) {
    const isLocalAuthApi =
      req.nextUrl.pathname.startsWith(LOCAL_AUTH_API_PREFIX) &&
      !req.nextUrl.pathname.startsWith(CHALLENGE_API_PREFIX);
    const isBuildInfoRead =
      req.nextUrl.pathname === '/api/build-info' &&
      (req.method === 'GET' || req.method === 'HEAD');
    if (isBuildInfoRead) {
      for (const cookie of req.cookies.getAll())
        req.cookies.delete(cookie.name);
      req.headers.delete('cookie');
      req.headers.delete('authorization');
    }
    const appSessionRefresh =
      isLocalAuthApi || isBuildInfoRead
        ? null
        : mounted
          ? await resolveMountedNovaSession(req)
          : await refreshAppSessionForRequest(req, {
              sessionMode: 'supabase-first',
              targetApp: 'nova',
            });

    if (appSessionRefresh && !appSessionRefresh.ok) {
      return appSessionFailureResponse(
        req,
        appSessionRefresh.error,
        appSessionRefresh.response
      );
    }

    const guardResponse = await guardApiProxyRequest(req, {
      prefixBase: 'proxy:nova:api',
    });
    if (guardResponse) {
      if (appSessionRefresh) {
        propagateAuthCookies(appSessionRefresh.response, guardResponse);
      }
      return preserveMfaRecoveryCookies(req, guardResponse);
    }

    if (isBuildInfoRead)
      return NextResponse.next({ request: { headers: req.headers } });

    return (
      appSessionRefresh?.response ??
      clearSupabaseAuthCookies(req, NextResponse.next())
    );
  }

  if (!mounted) {
    const verifyTokenResponse = await consumeVerifyTokenRequest(req, {
      locales: supportedLocales,
    });
    if (verifyTokenResponse) return verifyTokenResponse;
  }

  // Handle authentication and MFA with the centralized middleware
  const authRes = mounted ? await mountedNovaAuth(req) : await authProxy(req);
  if (authRes.status >= 400) return authRes;

  // If the auth middleware returned a redirect response, return it
  if (authRes.headers.has('Location')) {
    return authRes;
  }

  // Continue with locale handling
  const localeRes = handleLocale({ req });
  propagateAuthCookies(authRes, localeRes);
  return localeRes;
}

const LOCALE_COOKIE_ORIGINS = {
  canonicalOrigins: AUTH_CANONICAL_ORIGINS,
  webAppUrl: TTR_URL,
};

export const proxy = withCanonicalLocaleCookie(
  handleProxy,
  LOCALE_COOKIE_ORIGINS
);

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - robots.txt (SEO)
     * - sitemap.xml (SEO)
     * - site.webmanifest (SEO)
     * - monitoring (analytics)
     * Excludes files with the following extensions for static assets:
     * - svg
     * - png
     * - jpg
     * - jpeg
     * - pdf
     * - gif
     * - webp
     */

    // Asset extensions skip the proxy only at the root and inside public
    // asset folders, so protected routes can never bypass it via a suffix.
    '/((?!(?:_next/static|_next/image|monitoring)(?:/|$)|(?:favicon\\.ico|robots\\.txt|sitemap\\.xml|site\\.webmanifest)$|(?:media)/.+\\.(?:svg|png|jpg|jpeg|pdf|gif|webp)$|[^/]+\\.(?:svg|png|jpg|jpeg|pdf|gif|webp)$).*)',
  ],
};

const getSupportedLocale = (locale: string): Locale | null => {
  return supportedLocales.includes(locale as Locale)
    ? (locale as Locale)
    : null;
};

const getExistingLocale = (
  req: NextRequest
): {
  locale: Locale | null;
  cookie: string | null;
  pathname: string | null;
} => {
  // Get raw locale from pathname and cookie
  const rawLocaleFromPathname = req.nextUrl.pathname.split('/')[1] || '';
  const rawRocaleFromCookie = req.cookies.get(LOCALE_COOKIE_NAME)?.value || '';

  // Get supported locale from pathname and cookie
  const localeFromPathname = getSupportedLocale(rawLocaleFromPathname);
  const localeFromCookie = getSupportedLocale(rawRocaleFromCookie);

  const locale = localeFromPathname || localeFromCookie;

  return {
    locale,
    cookie: localeFromCookie,
    pathname: localeFromPathname,
  };
};

const getDefaultLocale = (
  req: NextRequest
): {
  locale: Locale;
} => ({
  locale: negotiateAcceptLanguage(
    req.headers.get('accept-language'),
    supportedLocales,
    defaultLocale
  ),
});

const getLocale = (
  req: NextRequest
): {
  locale: string;
  cookie: string | null;
  pathname: string | null;
  default: boolean;
} => {
  // Get locale from pathname and cookie
  const { locale: existingLocale, cookie, pathname } = getExistingLocale(req);

  // If locale is found, return it
  if (existingLocale) {
    return {
      locale: existingLocale,
      cookie,
      pathname,
      default: false,
    };
  }

  // If locale is not found, return default locale
  const { locale: defaultLocale } = getDefaultLocale(req);

  return {
    locale: defaultLocale,
    cookie,
    pathname,
    default: true,
  };
};

const handleLocale = ({ req }: { req: NextRequest }): NextResponse => {
  // Get locale from cookie or browser languages
  const { locale } = getLocale(req);

  const nextIntlMiddleware = createIntlMiddleware({
    alternateLinks: false,
    locales: supportedLocales,
    defaultLocale: locale as Locale,
    localeDetection: false,
    localePrefix: 'as-needed',
  });

  return nextIntlMiddleware(req);
};
