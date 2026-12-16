import {
  clearSupabaseAuthCookies,
  getAppSessionClaimsFromRequest,
  hasSupportedSupabaseAuthCookie,
  hasWebAppSessionTokenFromRequest,
} from '@tuturuuu/auth/app-session';
import { withCanonicalLocaleCookie } from '@tuturuuu/auth/locale-cookie';
import {
  appSessionFailureResponse,
  consumeVerifyTokenRequest,
  createCentralizedAuthProxy,
  getRequestHeadersWithResponseCookies,
  preserveMfaRecoveryCookies,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from '@tuturuuu/auth/proxy';
import {
  getCurrentUserDefaultWorkspace,
  withForwardedInternalApiAuth,
} from '@tuturuuu/internal-api';
import { negotiateAcceptLanguage } from '@tuturuuu/satellite/accept-language';
import {
  guardApiProxyRequest,
  hasAuthenticatedBearerToken,
} from '@tuturuuu/utils/api-proxy-guard';
import { ROOT_WORKSPACE_ID, toWorkspaceSlug } from '@tuturuuu/utils/constants';
import { isPersonalWorkspace } from '@tuturuuu/utils/workspace-helper';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import createIntlMiddleware from 'next-intl/middleware';
import {
  BASE_URL,
  LOCALE_COOKIE_NAME,
  PUBLIC_PATHS,
  TTR_URL,
} from './constants/common';
import { defaultLocale, type Locale, supportedLocales } from './i18n/routing';
import { FINANCE_INVOICE_ROUTE_POLICY } from './lib/api-route-policies';
import { isMountedFinance, mountedFinanceAuth } from './lib/mounted-auth';
import { pinFinanceDeployment } from './lib/vercel-deployment-pin';

// Create the centralized auth middleware
// MFA is disabled because satellite apps delegate auth to the web app.
// Sessions here are created via cross-app tokens that already require aal2 on web.
const authProxy = createCentralizedAuthProxy({
  canonicalOrigins: [BASE_URL],
  appSession: { sessionMode: 'supabase-first', targetApp: 'finance' },
  webAppUrl: TTR_URL,
  publicPaths: PUBLIC_PATHS,
  skipApiRoutes: true,
  excludeRootPath: true,
  mfa: { enabled: false },
});
const LOCAL_AUTH_API_PREFIX = '/api/auth/';

async function handleProxy(req: NextRequest): Promise<NextResponse> {
  const mounted = isMountedFinance(req);
  const finish = (response: NextResponse) =>
    pinFinanceDeployment(req, response);
  const workspaceUrl = (pathname: string) => {
    const url = new URL(req.url);
    url.pathname = `${req.nextUrl.basePath}${pathname}`;
    return url;
  };

  if (req.nextUrl.pathname.startsWith('/api')) {
    const isLocalAuthApi = req.nextUrl.pathname.startsWith(
      LOCAL_AUTH_API_PREFIX
    );
    const isBuildInfoRead =
      req.nextUrl.pathname === '/api/build-info' &&
      (req.method === 'GET' || req.method === 'HEAD');
    if (isBuildInfoRead) {
      for (const cookie of req.cookies.getAll())
        req.cookies.delete(cookie.name);
      req.headers.delete('cookie');
      req.headers.delete('authorization');
    }
    const hasBearerApiSession = hasAuthenticatedBearerToken(req.headers);
    const appSessionRefresh =
      mounted || isLocalAuthApi || isBuildInfoRead || hasBearerApiSession
        ? null
        : await refreshAppSessionForRequest(req, {
            sessionMode: 'supabase-first',
            targetApp: 'finance',
          });

    if (appSessionRefresh && !appSessionRefresh.ok) {
      return appSessionFailureResponse(
        req,
        appSessionRefresh.error,
        appSessionRefresh.response
      );
    }

    const guardResponse = await guardApiProxyRequest(req, {
      additionalRoutePolicies: [FINANCE_INVOICE_ROUTE_POLICY],
      prefixBase: 'proxy:finance:api',
    });
    if (guardResponse) {
      if (appSessionRefresh) {
        propagateAuthCookies(appSessionRefresh.response, guardResponse);
      }
      return finish(
        mounted ? guardResponse : preserveMfaRecoveryCookies(req, guardResponse)
      );
    }

    if (mounted || isBuildInfoRead)
      return finish(NextResponse.next({ request: { headers: req.headers } }));

    return finish(
      appSessionRefresh?.response ??
        clearSupabaseAuthCookies(req, NextResponse.next())
    );
  }

  const verifyTokenResponse = mounted
    ? null
    : await consumeVerifyTokenRequest(req, { locales: supportedLocales });
  if (verifyTokenResponse) {
    return finish(verifyTokenResponse);
  }

  // Handle authentication and MFA with the centralized middleware
  const authRes = mounted
    ? await mountedFinanceAuth(req)
    : await authProxy(req);
  if (authRes.status >= 400) return authRes;

  // If the auth middleware returned a redirect response, return it
  if (authRes.headers.has('Location')) {
    return finish(authRes);
  }

  const authRequestHeaders = getRequestHeadersWithResponseCookies(req, authRes);
  const authRequest = { headers: authRequestHeaders };
  const appSession = getAppSessionClaimsFromRequest(authRequest, {
    targetApp: 'finance',
  });
  const hasWebAppSession = hasWebAppSessionTokenFromRequest(authRequest);
  const hasSupabaseSession = hasSupportedSupabaseAuthCookie(authRequest);
  const hasSatelliteSession =
    hasSupabaseSession || Boolean(appSession && hasWebAppSession);

  // Handle direct navigation to workspace IDs that are personal workspaces
  // Check if the path matches /[locale]/[wsId] or /[wsId] pattern where wsId is a UUID
  const pathSegments = req.nextUrl.pathname.split('/').filter(Boolean);
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  let potentialWorkspaceId: string | null = null;
  let hasLocaleInPath = false;

  const isRootWorkspaceSegment = (segment?: string) =>
    segment?.toLowerCase() === ROOT_WORKSPACE_ID.toLowerCase();

  if (pathSegments.length >= 1) {
    // Check if first segment is a locale
    if (
      pathSegments[0] &&
      supportedLocales.includes(pathSegments[0] as Locale)
    ) {
      hasLocaleInPath = true;
      // Check if second segment is a workspace ID
      if (pathSegments.length >= 2 && pathSegments[1]) {
        const candidate = pathSegments[1];
        if (isRootWorkspaceSegment(candidate)) {
          potentialWorkspaceId = ROOT_WORKSPACE_ID;
        } else if (uuidRegex.test(candidate)) {
          potentialWorkspaceId = candidate;
        }
      }
    } else if (pathSegments[0]) {
      // First segment is a workspace ID (no locale in path)
      if (isRootWorkspaceSegment(pathSegments[0])) {
        potentialWorkspaceId = ROOT_WORKSPACE_ID;
      } else if (uuidRegex.test(pathSegments[0])) {
        potentialWorkspaceId = pathSegments[0];
      }
    }
  }

  // Remap root workspace URL to the internal workspace slug for consistency
  if (potentialWorkspaceId === ROOT_WORKSPACE_ID) {
    const wsIdIndex = hasLocaleInPath ? 1 : 0;
    const newPathSegments = [...pathSegments];

    if (newPathSegments[wsIdIndex] !== 'internal') {
      newPathSegments[wsIdIndex] = 'internal';
      const redirectUrl = workspaceUrl(`/${newPathSegments.join('/')}`);

      const rootRedirect = NextResponse.redirect(redirectUrl);
      propagateAuthCookies(authRes, rootRedirect);
      return finish(rootRedirect);
    }
  }

  // If we found a potential workspace ID, check if it's a personal workspace
  if (potentialWorkspaceId) {
    try {
      if (hasSatelliteSession) {
        const isPersonal = await isPersonalWorkspace(potentialWorkspaceId);

        if (isPersonal) {
          // Construct the redirect URL replacing the workspace ID with 'personal'
          const newPathSegments = [...pathSegments];
          const wsIdIndex = hasLocaleInPath ? 1 : 0;
          newPathSegments[wsIdIndex] = 'personal';

          const redirectUrl = workspaceUrl(`/${newPathSegments.join('/')}`);

          const personalRedirect = NextResponse.redirect(redirectUrl);
          propagateAuthCookies(authRes, personalRedirect);
          return finish(personalRedirect);
        }
      }
    } catch (error) {
      console.error('Error checking personal workspace in middleware:', error);
      // Continue with normal flow if there's an error
    }
  }

  // Handle authenticated users accessing the root path or root with locale
  // Redirect to their default workspace's finance page
  const isRootPath = req.nextUrl.pathname === '/';
  const isLocaleRootPath =
    pathSegments.length === 1 &&
    supportedLocales.includes(pathSegments[0] as Locale);

  const skipWorkspaceRedirect = req.nextUrl.searchParams.has('no-redirect');
  const isHashNavigation = req.nextUrl.searchParams.has('hash-nav');
  const isMultiAccountFlow = req.nextUrl.searchParams.has('multiAccount');

  if (
    (isRootPath || isLocaleRootPath) &&
    !skipWorkspaceRedirect &&
    !isHashNavigation &&
    !isMultiAccountFlow &&
    (mounted || hasSatelliteSession)
  ) {
    let target = 'personal';
    try {
      const defaultWorkspace = await getCurrentUserDefaultWorkspace(
        withForwardedInternalApiAuth(authRequestHeaders)
      );

      if (defaultWorkspace) {
        target = toWorkspaceSlug(defaultWorkspace.id, {
          personal: defaultWorkspace.personal ?? false,
        });
      }
    } catch (error) {
      console.error('Error handling root path redirect:', error);
    }
    const localePrefix = isLocaleRootPath ? `/${pathSegments[0]}` : '';
    const redirect = NextResponse.redirect(
      workspaceUrl(`${localePrefix}/${target}`)
    );
    propagateAuthCookies(authRes, redirect);
    return finish(redirect);
  }

  // Continue with locale handling
  const localeRes = handleLocale({ req });
  propagateAuthCookies(authRes, localeRes);
  return finish(localeRes);
}

const LOCALE_COOKIE_ORIGINS = {
  canonicalOrigins: [BASE_URL],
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
