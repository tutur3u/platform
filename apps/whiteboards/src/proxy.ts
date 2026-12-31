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
  createMountedAppAuth,
  getRequestHeadersWithResponseCookies,
  preserveMfaRecoveryCookies,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from '@tuturuuu/auth/proxy';
import {
  mountedSessionFailureResponse,
  withoutExpiringCookies,
} from '@tuturuuu/auth/proxy/mounted-failure';
import {
  getCurrentUserDefaultWorkspace,
  withForwardedInternalApiAuth,
} from '@tuturuuu/internal-api';
import { negotiateAcceptLanguage } from '@tuturuuu/satellite/accept-language';
import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { isPersonalWorkspace } from '@tuturuuu/utils/workspace-helper';
import type { NextRequest } from '@tuturuuu/start-bridge/next/server';
import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import createIntlMiddleware from 'next-intl/middleware';
import {
  BASE_URL,
  LOCALE_COOKIE_NAME,
  PUBLIC_PATHS,
  TTR_URL,
} from './constants/common';
import { defaultLocale, type Locale, supportedLocales } from './i18n/routing';

// Create the centralized auth middleware
// MFA is disabled because satellite apps delegate auth to the web app.
// Sessions here are created via cross-app tokens that already require aal2 on web.
const authProxy = createCentralizedAuthProxy({
  canonicalOrigins: [BASE_URL],
  appSession: { sessionMode: 'supabase-first', targetApp: 'whiteboards' },
  webAppUrl: TTR_URL,
  publicPaths: PUBLIC_PATHS,
  skipApiRoutes: true,
  excludeRootPath: true,
  mfa: { enabled: false },
});
const LOCAL_AUTH_API_PREFIX = '/api/auth/';

function workspaceRedirectUrl(req: NextRequest, path: string) {
  const url = new URL(withAppBase(path, req.nextUrl.basePath), req.nextUrl);
  url.search = req.nextUrl.search;
  return url;
}

const mountedAuth = createMountedAppAuth({ targetApp: 'whiteboards' });

async function handleProxy(req: NextRequest): Promise<NextResponse> {
  const mounted = mountedAuth.isMounted(req);
  if (req.nextUrl.pathname.startsWith('/api')) {
    const isLocalAuthApi = req.nextUrl.pathname.startsWith(
      LOCAL_AUTH_API_PREFIX
    );
    // Release identity is public (the native Worker serves it before any
    // session work): no refresh, and no ambient identity reaches the handler.
    const isBuildInfoRead =
      req.nextUrl.pathname === '/api/build-info' &&
      (req.method === 'GET' || req.method === 'HEAD');
    if (isBuildInfoRead) {
      for (const cookie of req.cookies.getAll())
        req.cookies.delete(cookie.name);
      req.headers.delete('cookie');
      req.headers.delete('authorization');
      return NextResponse.next({ request: { headers: req.headers } });
    }
    const appSessionRefresh = isLocalAuthApi
      ? null
      : mounted
        ? await mountedAuth.resolveSession(req)
        : await refreshAppSessionForRequest(req, {
            sessionMode: 'supabase-first',
            targetApp: 'whiteboards',
          });

    // On the apex mount the shared session cookies belong to Web, so the auth
    // passthrough, a session failure and a guard rejection do not clear them.
    // A successful session read returns its cookie headers unfiltered.
    if (appSessionRefresh && !appSessionRefresh.ok) {
      return (
        mounted ? mountedSessionFailureResponse : appSessionFailureResponse
      )(req, appSessionRefresh.error, appSessionRefresh.response);
    }

    const guardResponse = await guardApiProxyRequest(req, {
      prefixBase: 'proxy:whiteboards:api',
    });
    if (guardResponse) {
      if (appSessionRefresh) {
        propagateAuthCookies(appSessionRefresh.response, guardResponse);
      }
      return mounted
        ? withoutExpiringCookies(guardResponse)
        : preserveMfaRecoveryCookies(req, guardResponse);
    }

    return (
      appSessionRefresh?.response ??
      (mounted
        ? NextResponse.next()
        : clearSupabaseAuthCookies(req, NextResponse.next()))
    );
  }

  const verifyTokenResponse = mounted
    ? null
    : await consumeVerifyTokenRequest(req, {
        locales: supportedLocales,
      });
  if (verifyTokenResponse) {
    return verifyTokenResponse;
  }

  // Handle authentication and MFA with the centralized middleware
  const authRes = mounted ? await mountedAuth.auth(req) : await authProxy(req);
  if (authRes.status >= 400) return authRes;

  // If the auth middleware returned a redirect response, return it
  if (authRes.headers.has('Location')) {
    return authRes;
  }

  const authRequestHeaders = getRequestHeadersWithResponseCookies(req, authRes);
  const authRequest = { headers: authRequestHeaders };
  const appSession = getAppSessionClaimsFromRequest(authRequest, {
    targetApp: 'whiteboards',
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
      const redirectUrl = workspaceRedirectUrl(
        req,
        `/${newPathSegments.join('/')}`
      );

      const rootRedirect = NextResponse.redirect(redirectUrl);
      propagateAuthCookies(authRes, rootRedirect);
      return rootRedirect;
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

          const redirectUrl = workspaceRedirectUrl(
            req,
            `/${newPathSegments.join('/')}`
          );

          const personalRedirect = NextResponse.redirect(redirectUrl);
          propagateAuthCookies(authRes, personalRedirect);
          return personalRedirect;
        }
      }
    } catch (error) {
      console.error('Error checking personal workspace in middleware:', error);
      // Continue with normal flow if there's an error
    }
  }

  // Handle authenticated users accessing the root path or root with locale
  // Redirect to their default workspace's Whiteboards page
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
    // The mounted auth redirects to login unless it resolved the shared
    // session, so a mounted request that reaches here is signed in.
    (hasSatelliteSession || mounted)
  ) {
    // The signed-in root has no page of its own, so every outcome redirects:
    // a failed or empty default-workspace lookup lands on the personal
    // workspace instead of falling through to the not-found page.
    let target = 'personal';
    try {
      const defaultWorkspace = await getCurrentUserDefaultWorkspace(
        withForwardedInternalApiAuth(authRequestHeaders)
      );

      if (defaultWorkspace && !defaultWorkspace.personal) {
        target =
          defaultWorkspace.id === ROOT_WORKSPACE_ID
            ? 'internal'
            : defaultWorkspace.id;
      }
    } catch (error) {
      console.error('Error resolving default workspace for root path:', error);
    }

    const wsRedirect = NextResponse.redirect(
      workspaceRedirectUrl(req, `/${target}`)
    );
    // The workspace path carries no language, so the one asked for in the URL
    // moves to the locale cookie. It is set before the session cookies, which
    // are appended to the header.
    const { cookie, pathname } = getExistingLocale(req);
    if (pathname && pathname !== cookie)
      wsRedirect.cookies.set(LOCALE_COOKIE_NAME, pathname, {
        path: req.nextUrl.basePath || '/',
        sameSite: 'lax',
      });
    propagateAuthCookies(authRes, wsRedirect);
    return wsRedirect;
  }

  // Continue with locale handling
  const localeRes = handleLocale({ req });
  propagateAuthCookies(authRes, localeRes);
  return localeRes;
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
     * Match every request path except the framework and public static files
     * this app ships, each named exactly (or by directory):
     * - _next/static, _next/image (framework assets)
     * - monitoring (analytics)
     * - media/ (public images)
     * - favicon.ico, robots.txt, sitemap.xml, site.webmanifest
     * - apple-touch-icon.png, favicon-16x16.png, favicon-32x32.png,
     *   android-chrome-192x192.png, android-chrome-512x512.png
     *
     * There is deliberately no extension-based exclusion: a board or workspace
     * path that ends in .png, .svg or .pdf still runs the proxy and its
     * session check.
     */
    '/((?!(?:_next/static|_next/image|monitoring|media)(?:/|$)|(?:favicon\\.ico|robots\\.txt|sitemap\\.xml|site\\.webmanifest|apple-touch-icon\\.png|favicon-(?:16x16|32x32)\\.png|android-chrome-(?:192x192|512x512)\\.png)$).*)',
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
