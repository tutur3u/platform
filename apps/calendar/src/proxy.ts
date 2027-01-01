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
  normalizeAuthRedirectPath,
  preserveMfaRecoveryCookies,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from '@tuturuuu/auth/proxy';
import { mountedSessionFailureResponse } from '@tuturuuu/auth/proxy/mounted-failure';
import {
  getCurrentUserDefaultWorkspace,
  withForwardedInternalApiAuth,
} from '@tuturuuu/internal-api';
import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import {
  guardApiProxyRequest,
  hasAuthenticatedBearerToken,
  isTrustedProxyBypassRequest,
} from '@tuturuuu/utils/api-proxy-guard';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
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
import { type Locale, supportedLocales } from './i18n/routing';
import {
  nativeCallbackProvider,
  nativeReturnPage,
} from './lib/calendar/native-return';
import { readNativeFlow } from './lib/calendar/native-flow';
import { centralCalendarLoginUrl } from './lib/central-login';
import {
  preferredCalendarLocale,
  resolveCalendarLocale,
} from './runtime/request-locale';

// Exact login documents (optionally locale-prefixed, optional trailing slash).
const LOGIN_DOCUMENT_PATH = new RegExp(
  `^/(?:(?:${supportedLocales.join('|')})/)?login/?$`,
  'u'
);

const AUTH_PUBLIC_PATHS = [
  ...PUBLIC_PATHS,
  '/login',
  ...supportedLocales.map((locale) => `/${locale}/login`),
];

// Create the centralized auth middleware
// MFA is disabled because satellite apps delegate auth to the web app.
// Sessions here are created via cross-app tokens that already require aal2 on web.
const authProxy = createCentralizedAuthProxy({
  canonicalOrigins: [BASE_URL],
  appSession: { sessionMode: 'supabase-first', targetApp: 'calendar' },
  webAppUrl: TTR_URL,
  publicPaths: AUTH_PUBLIC_PATHS,
  skipApiRoutes: true,
  excludeRootPath: true,
  mfa: { enabled: false },
});
const LOCAL_AUTH_API_PREFIX = '/api/auth/';

// Invitation links are opened by guests who may have no Tuturuuu session, so
// these two exact paths skip the session gate. Matching is exact on the
// basePath-relative pathname; a prefix, suffix, case or encoding variant stays
// behind the gate.
const PUBLIC_INVITATION_LINK_PATHS = new Set([
  '/api/v1/calendar/invitations/rsvp',
  '/api/v1/calendar/invitations/unsubscribe',
]);

function isPublicInvitationLinkRequest(req: NextRequest) {
  return (
    (req.method === 'GET' || req.method === 'POST') &&
    PUBLIC_INVITATION_LINK_PATHS.has(req.nextUrl.pathname)
  );
}

const mountedAuth = createMountedAppAuth({ targetApp: 'calendar' });

async function handleProxy(req: NextRequest): Promise<NextResponse> {
  const response = await routeProxy(req);
  // Every redirect here depends on the visitor's session, workspace or locale,
  // so neither a browser nor an edge cache may store or replay it.
  if (response.headers.has('Location')) {
    response.headers.set('Cache-Control', 'private, no-store');
  }
  return response;
}

async function routeProxy(req: NextRequest): Promise<NextResponse> {
  const mounted = mountedAuth.isMounted(req);
  const native = nativeCallbackProvider(
    req.method,
    req.nextUrl.pathname,
    req.nextUrl.searchParams
  );
  if (native || isPublicInvitationLinkRequest(req)) {
    // The handler authenticates by link token only. Drop any credential before
    // the guard and the handler see the request, and set no cookie.
    req.headers.delete('cookie');
    req.headers.delete('authorization');
    const guardResponse = await guardApiProxyRequest(req, {
      prefixBase: 'proxy:calendar:api',
    });
    if (guardResponse) return guardResponse;
    if (native && !readNativeFlow(native, req.nextUrl.searchParams))
      return nativeReturnPage(req, native);
    return NextResponse.next({
      request: { headers: new Headers(req.headers) },
    });
  }
  if (req.nextUrl.pathname.startsWith('/api')) {
    const isLocalAuthApi = req.nextUrl.pathname.startsWith(
      LOCAL_AUTH_API_PREFIX
    );
    const hasBearerApiSession = hasAuthenticatedBearerToken(req.headers);
    // Scheduler credentials authenticate independently of browser sessions.
    // Keep the shared guard and route-level secret checks in place.
    const hasTrustedCron =
      req.nextUrl.pathname.startsWith('/api/cron/') &&
      isTrustedProxyBypassRequest(req.nextUrl.pathname, req.headers);
    const appSessionRefresh =
      isLocalAuthApi || hasBearerApiSession || hasTrustedCron
        ? null
        : mounted
          ? await mountedAuth.resolveSession(req)
          : await refreshAppSessionForRequest(req, {
              sessionMode: 'supabase-first',
              targetApp: 'calendar',
            });

    if (appSessionRefresh && !appSessionRefresh.ok) {
      return (
        mounted ? mountedSessionFailureResponse : appSessionFailureResponse
      )(req, appSessionRefresh.error, appSessionRefresh.response);
    }

    const isNativePreference =
      (req.method === 'GET' || req.method === 'PATCH') &&
      /^\/api\/v1\/(?:users\/calendar-settings|workspaces\/[a-zA-Z0-9_-]+\/calendar-settings)$/u.test(
        req.nextUrl.pathname
      );
    const guardResponse = await guardApiProxyRequest(req, {
      prefixBase: isNativePreference
        ? 'proxy:calendar:preferences'
        : 'proxy:calendar:api',
      ...(isNativePreference
        ? {
            useVerifiedBearerActor: true,
            diagnosticPolicyName: 'calendar-native-preferences',
          }
        : {}),
    });
    if (guardResponse) {
      if (appSessionRefresh) {
        propagateAuthCookies(appSessionRefresh.response, guardResponse);
      }
      return preserveMfaRecoveryCookies(req, guardResponse);
    }

    return (
      appSessionRefresh?.response ??
      (mounted
        ? NextResponse.next()
        : clearSupabaseAuthCookies(req, NextResponse.next()))
    );
  }

  const isDocumentRequest = req.method === 'GET' || req.method === 'HEAD';
  const publicCompletion =
    isDocumentRequest &&
    PUBLIC_PATHS.includes(req.nextUrl.pathname) &&
    !req.nextUrl.searchParams.has('token');
  if (
    mounted &&
    req.method !== 'GET' &&
    req.method !== 'HEAD' &&
    /^\/(?:en\/|vi\/)?verify-token\/?$/u.test(req.nextUrl.pathname)
  ) {
    return new NextResponse(null, {
      status: 405,
      headers: { Allow: 'GET, HEAD', 'Cache-Control': 'private, no-store' },
    });
  }

  const verifyTokenResponse =
    mounted || publicCompletion
      ? null
      : await consumeVerifyTokenRequest(req, { locales: supportedLocales });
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
  if (publicCompletion) {
    const completionLocale = resolveCalendarLocale(req);
    authRequestHeaders.set('x-next-intl-locale', completionLocale);
    // Only `/[locale]/verify-token` exists as a route, so an unprefixed
    // completion path is served from its resolved-locale route in place.
    const completionResponse = hasLocalePrefix(req.nextUrl.pathname)
      ? NextResponse.next({ request: { headers: authRequestHeaders } })
      : NextResponse.rewrite(withLocalePrefix(req.nextUrl, completionLocale), {
          request: { headers: authRequestHeaders },
        });
    const completion = mounted
      ? completionResponse
      : clearSupabaseAuthCookies(req, completionResponse);
    propagateAuthCookies(authRes, completion);
    return completion;
  }
  const authRequest = { headers: authRequestHeaders };
  const appSession = getAppSessionClaimsFromRequest(authRequest, {
    targetApp: 'calendar',
  });
  const hasWebAppSession = hasWebAppSessionTokenFromRequest(authRequest);
  const hasSupabaseSession = hasSupportedSupabaseAuthCookie(authRequest);
  const hasSatelliteSession =
    mounted || hasSupabaseSession || Boolean(appSession && hasWebAppSession);

  // Handle direct navigation to workspace IDs that are personal workspaces
  // Check if the path matches /[locale]/[wsId] or /[wsId] pattern where wsId is a UUID
  const pathSegments = req.nextUrl.pathname.split('/').filter(Boolean);
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  let potentialWorkspaceId: string | null = null;
  let hasLocaleInPath = false;

  const isRootWorkspaceSegment = (segment?: string) =>
    segment?.toLowerCase() === ROOT_WORKSPACE_ID.toLowerCase();
  const loginSegmentIndex =
    pathSegments[0] && supportedLocales.includes(pathSegments[0] as Locale)
      ? 1
      : 0;
  const isLoginPath = pathSegments[loginSegmentIndex] === 'login';
  // Only signature-verified app-session claims prove a live session here; a
  // Supabase or Web session cookie name alone may be stale.
  const hasVerifiedSession = Boolean(appSession);

  // A cookie name alone does not prove a live session. On the mount the login
  // page verifies the shared session itself, so a stale cookie reaches the Web
  // handoff instead of bouncing between login and a protected page.
  if (isLoginPath && hasVerifiedSession && !mounted) {
    const nextPath = normalizeAuthRedirectPath(
      req.nextUrl.searchParams.get('next') ??
        req.nextUrl.searchParams.get('nextUrl'),
      req.nextUrl.origin,
      '/personal'
    );
    const loginRedirect = clearSupabaseAuthCookies(
      req,
      NextResponse.redirect(
        new URL(withAppBase(nextPath, req.nextUrl.basePath), req.nextUrl)
      )
    );
    propagateAuthCookies(authRes, loginRedirect);
    return loginRedirect;
  }

  // The login document is prerendered under Cache Components, so a signed-out
  // visitor would receive the cached 200 shell before the page's redirect()
  // runs. Answer the central sign-in handoff here as an uncached 307 that
  // mirrors the login page: config-pinned BASE_URL return target, normalized
  // same-origin next path, and no handoff token.
  if (
    !mounted &&
    !hasVerifiedSession &&
    (req.method === 'GET' || req.method === 'HEAD') &&
    LOGIN_DOCUMENT_PATH.test(req.nextUrl.pathname)
  ) {
    const handoff = NextResponse.redirect(
      centralCalendarLoginUrl(
        req.nextUrl.searchParams.get('next') ??
          req.nextUrl.searchParams.get('nextUrl')
      ),
      307
    );
    // A stale Supabase cookie is the only cookie this response clears, so it
    // cannot re-enter the signed-in branch above.
    return hasSupabaseSession
      ? clearSupabaseAuthCookies(req, handoff)
      : handoff;
  }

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
      const redirectUrl = new URL(
        withAppBase(`/${newPathSegments.join('/')}`, req.nextUrl.basePath),
        req.nextUrl
      );
      redirectUrl.search = req.nextUrl.search;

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

          const redirectUrl = new URL(
            withAppBase(`/${newPathSegments.join('/')}`, req.nextUrl.basePath),
            req.nextUrl
          );
          // Preserve query parameters
          redirectUrl.search = req.nextUrl.search;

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
  // Redirect to their default workspace's calendar page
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
    hasSatelliteSession
  ) {
    try {
      const defaultWorkspace = await getCurrentUserDefaultWorkspace(
        withForwardedInternalApiAuth(authRequestHeaders)
      );
      const target = defaultWorkspace
        ? defaultWorkspace.personal
          ? 'personal'
          : defaultWorkspace.id === ROOT_WORKSPACE_ID
            ? 'internal'
            : defaultWorkspace.id
        : 'personal';
      const redirectUrl = new URL(
        withAppBase(`/${target}`, req.nextUrl.basePath),
        req.nextUrl
      );
      redirectUrl.search = req.nextUrl.search;
      const wsRedirect = NextResponse.redirect(redirectUrl);
      propagateAuthCookies(authRes, wsRedirect);
      return wsRedirect;
    } catch {
      const redirectUrl = new URL(
        withAppBase('/personal', req.nextUrl.basePath),
        req.nextUrl
      );
      redirectUrl.search = req.nextUrl.search;
      const fallbackRedirect = NextResponse.redirect(redirectUrl);
      propagateAuthCookies(authRes, fallbackRedirect);
      return fallbackRedirect;
    }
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
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - robots.txt (SEO)
     * - sitemap.xml (SEO)
     * - site.webmanifest (SEO)
     * Excludes files with the following extensions for static assets:
     * - svg
     * - png
     * - jpg
     * - jpeg
     * - pdf
     * - gif
     * - webp
     */

    // Asset extensions skip the proxy only at the root and inside the public
    // media folders the app ships (runtime/proxy-matcher.test.ts keeps the
    // list in step with `public/media`).
    '/((?!(?:_next/static|_next/image)(?:/|$)|(?:favicon\\.ico|robots\\.txt|sitemap\\.xml|site\\.webmanifest)$|offline\\.(?:html|css|js)$|serwist/sw\\.js(?:\\.map)?$|media/(?:(?:background|logos|marketing/education|official-logos|sounds)/)?[^/]+\\.(?:svg|png|jpg|jpeg|pdf|gif|webp)$|[^/]+\\.(?:svg|png|jpg|jpeg|pdf|gif|webp)$).*)',
    // Next prefixes matchers with the base path, and the pattern above then
    // needs a slash after it; the root matcher covers the bare `/calendar`.
    '/',
  ],
};

const hasLocalePrefix = (pathname: string) =>
  getSupportedLocale(pathname.split('/')[1] ?? '') !== null;

const withLocalePrefix = (url: NextRequest['nextUrl'], locale: Locale) => {
  const target = url.clone();
  target.pathname = `/${locale}${url.pathname}`;
  return target;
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
} => {
  return {
    locale: preferredCalendarLocale(req.headers.get('accept-language')),
  };
};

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
