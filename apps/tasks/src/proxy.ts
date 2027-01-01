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
  normalizeAuthRedirectPath,
  preserveMfaRecoveryCookies,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from '@tuturuuu/auth/proxy';
import { withForwardedInternalApiAuth } from '@tuturuuu/internal-api';
import { negotiateAcceptLanguage } from '@tuturuuu/satellite/accept-language';
import {
  guardApiProxyRequest,
  hasAuthenticatedBearerToken,
} from '@tuturuuu/utils/api-proxy-guard';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { getAllowedFirstPartyCorsOrigin } from '@tuturuuu/utils/first-party-cors';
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
import {
  isMountedTasks,
  mountedTasksAuth,
  resolveMountedTasksSession,
} from './lib/mounted-auth';
import { isActorPersonalWorkspace } from './lib/personal-workspace-check';
import { PAGE_REWRITE_HEADER } from './lib/page-rewrite';
import { platformWorkspaceUrl, proxyAppUrl } from './lib/proxy-app-url';
import {
  isRootRedirectExcluded,
  resolveTasksRootEntry,
} from './lib/tasks/root-entry';
import { isPublicTasksPathname } from './public-pages';
import { findSessionlessApiRoute } from './sessionless-api';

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
  appSession: { sessionMode: 'supabase-first', targetApp: 'tasks' },
  webAppUrl: TTR_URL,
  publicPaths: AUTH_PUBLIC_PATHS,
  isPublicPath: isPublicTasksPathname,
  skipApiRoutes: true,
  excludeRootPath: true,
  mfa: { enabled: false },
});
const LOCAL_AUTH_API_PREFIX = '/api/auth/';
const CORS_METHODS = 'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS';
const CORS_HEADERS =
  'authorization,content-type,x-requested-with,x-sdk-client,x-tuturuuu-client';
const TASKS_OWNED_WORKSPACE_ROUTE_PREFIXES = new Set([
  'analytics',
  'boards',
  'calendar',
  'cycles',
  'goals',
  'leaderboard',
  'progress',
  'tasks',
]);
const TASKS_NON_WORKSPACE_SEGMENTS = new Set([
  'login',
  'shared',
  'verify-token',
]);
const SOCIAL_LINK_PREVIEW_USER_AGENT =
  /(?:facebookexternalhit|facebot|twitterbot|linkedinbot|slackbot|discordbot|telegrambot|whatsapp|skypeuripreview|google-pagerenderer|googlebot|bingbot|pinterestbot)/iu;

function isTaskLinkPreviewRequest(req: NextRequest) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;

  const userAgent = req.headers.get('user-agent') ?? '';
  if (!SOCIAL_LINK_PREVIEW_USER_AGENT.test(userAgent)) return false;

  const segments = req.nextUrl.pathname.split('/').filter(Boolean);
  if (supportedLocales.includes(segments[0] as Locale)) segments.shift();

  if (segments[0] === 'shared' && segments[1] === 'task' && segments[2]) {
    return true;
  }

  const routeRoot = segments[1];
  if (routeRoot === 'tasks' && segments[2]) return true;

  return (
    routeRoot === 'boards' &&
    Boolean(segments[2]) &&
    Boolean(req.nextUrl.searchParams.get('task'))
  );
}

function getTaskLinkPreviewRewrite(req: NextRequest) {
  if (!isTaskLinkPreviewRequest(req)) return null;

  const { locale } = getLocale(req);
  const previewUrl = proxyAppUrl(req, `/${locale}/task-link-preview`);
  const response = NextResponse.rewrite(previewUrl, {
    request: { headers: withPageRewrite(req, previewUrl) },
  });
  response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  response.headers.append('Vary', 'User-Agent');
  return response;
}

/** Names a page rewrite for the native Start loader (see `page-rewrite`). */
function withPageRewrite(req: NextRequest, destination: URL) {
  const base = req.nextUrl.basePath;
  const { pathname, search } = destination;
  const appPath =
    base && (pathname === base || pathname.startsWith(`${base}/`))
      ? pathname.slice(base.length) || '/'
      : pathname;
  const headers = new Headers(req.headers);
  headers.set(PAGE_REWRITE_HEADER, `${appPath}${search}`);
  return headers;
}

function getNonTasksWorkspaceRedirect(req: NextRequest) {
  const segments = req.nextUrl.pathname.split('/').filter(Boolean);
  if (supportedLocales.includes(segments[0] as Locale)) segments.shift();

  const workspaceSegment = segments[0];
  if (!workspaceSegment || TASKS_NON_WORKSPACE_SEGMENTS.has(workspaceSegment)) {
    return null;
  }

  const routeRoot = segments[1];
  if (routeRoot && TASKS_OWNED_WORKSPACE_ROUTE_PREFIXES.has(routeRoot)) {
    return null;
  }

  const destination = platformWorkspaceUrl(
    TTR_URL,
    req.nextUrl.pathname,
    req.nextUrl.search
  );
  return destination
    ? NextResponse.redirect(destination)
    : new NextResponse('Invalid workspace path', { status: 400 });
}

/**
 * Habits are managed in the settings dialog, not on a page of their own. The
 * website sends its `/habits` addresses here, so sending them back as a
 * section Tasks doesn't own would never end.
 */
function getHabitsRedirect(req: NextRequest) {
  const segments = req.nextUrl.pathname.split('/').filter(Boolean);
  const locale = supportedLocales.includes(segments[0] as Locale)
    ? segments.shift()
    : undefined;
  const [workspace, section] = segments;
  if (
    !workspace ||
    section !== 'habits' ||
    TASKS_NON_WORKSPACE_SEGMENTS.has(workspace)
  ) {
    return null;
  }

  const destination = proxyAppUrl(
    req,
    `${locale ? `/${locale}` : ''}/${workspace}/boards${req.nextUrl.search}`
  );
  destination.searchParams.set('settingsTab', 'task_habits');
  return NextResponse.redirect(destination);
}

function getAllowedFirstPartyOrigin(origin: string | null) {
  return getAllowedFirstPartyCorsOrigin(origin);
}

function withTaskApiCors(request: NextRequest, response: NextResponse) {
  const allowedOrigin = getAllowedFirstPartyOrigin(
    request.headers.get('origin')
  );

  if (!allowedOrigin) {
    return response;
  }

  response.headers.set('Access-Control-Allow-Origin', allowedOrigin);
  response.headers.set('Access-Control-Allow-Credentials', 'true');
  response.headers.set('Access-Control-Allow-Methods', CORS_METHODS);
  response.headers.set(
    'Access-Control-Allow-Headers',
    request.headers.get('access-control-request-headers') ?? CORS_HEADERS
  );
  response.headers.append('Vary', 'Origin');
  response.headers.append('Vary', 'Access-Control-Request-Headers');

  return response;
}

async function handleProxy(req: NextRequest): Promise<NextResponse> {
  // On tuturuuu.com/tasks the session belongs to Web: Tasks reads its access
  // token and never refreshes or writes one.
  const mounted = isMountedTasks(req);
  if (req.nextUrl.pathname.startsWith('/api')) {
    if (req.method === 'OPTIONS') {
      return withTaskApiCors(req, new NextResponse(null, { status: 204 }));
    }

    const isLocalAuthApi = req.nextUrl.pathname.startsWith(
      LOCAL_AUTH_API_PREFIX
    );
    // Public or self-authenticating routes (see sessionless-api.ts): no
    // session refresh, and no ambient identity reaches the handler.
    const sessionlessRoute = findSessionlessApiRoute(
      req.nextUrl.pathname,
      req.method
    );
    const isSessionlessApi = sessionlessRoute !== null;
    if (sessionlessRoute) {
      for (const cookie of req.cookies.getAll())
        req.cookies.delete(cookie.name);
      req.headers.delete('cookie');
      if (!sessionlessRoute.keepAuthorization)
        req.headers.delete('authorization');
    }
    const hasBearerApiSession = hasAuthenticatedBearerToken(req.headers);
    const appSessionRefresh =
      isLocalAuthApi || isSessionlessApi || hasBearerApiSession
        ? null
        : mounted
          ? await resolveMountedTasksSession(req)
          : await refreshAppSessionForRequest(req, {
              sessionMode: 'supabase-first',
              targetApp: 'tasks',
            });

    if (appSessionRefresh && !appSessionRefresh.ok) {
      return withTaskApiCors(
        req,
        appSessionFailureResponse(
          req,
          appSessionRefresh.error,
          appSessionRefresh.response
        )
      );
    }

    const guardResponse = await guardApiProxyRequest(req, {
      prefixBase: 'proxy:tasks:api',
    });
    if (guardResponse) {
      if (appSessionRefresh) {
        propagateAuthCookies(appSessionRefresh.response, guardResponse);
      }
      return withTaskApiCors(
        req,
        preserveMfaRecoveryCookies(req, guardResponse)
      );
    }

    if (isSessionlessApi)
      return withTaskApiCors(
        req,
        NextResponse.next({ request: { headers: req.headers } })
      );

    return withTaskApiCors(
      req,
      appSessionRefresh?.response ??
        clearSupabaseAuthCookies(req, NextResponse.next())
    );
  }

  const taskLinkPreviewRewrite = getTaskLinkPreviewRewrite(req);
  if (taskLinkPreviewRewrite) return taskLinkPreviewRewrite;

  if (!mounted) {
    const verifyTokenResponse = await consumeVerifyTokenRequest(req, {
      locales: supportedLocales,
    });
    if (verifyTokenResponse) {
      return verifyTokenResponse;
    }
  }

  // Handle authentication and MFA with the centralized middleware
  const authRes = mounted ? await mountedTasksAuth(req) : await authProxy(req);
  if (authRes.status >= 400) return authRes;

  // If the auth middleware returned a redirect response, return it
  if (authRes.headers.has('Location')) {
    return authRes;
  }

  const authRequestHeaders = getRequestHeadersWithResponseCookies(req, authRes);
  const authRequest = { headers: authRequestHeaders };
  const appSession = getAppSessionClaimsFromRequest(authRequest, {
    targetApp: 'tasks',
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
  const loginSegmentIndex =
    pathSegments[0] && supportedLocales.includes(pathSegments[0] as Locale)
      ? 1
      : 0;
  const isLoginPath = pathSegments[loginSegmentIndex] === 'login';

  if (isLoginPath && hasSatelliteSession) {
    const nextPath = normalizeAuthRedirectPath(
      req.nextUrl.searchParams.get('next') ??
        req.nextUrl.searchParams.get('nextUrl'),
      req.nextUrl.origin,
      '/personal/tasks'
    );
    const loginRedirect = clearSupabaseAuthCookies(
      req,
      NextResponse.redirect(proxyAppUrl(req, nextPath))
    );
    propagateAuthCookies(authRes, loginRedirect);
    return loginRedirect;
  }

  const nonTasksWorkspaceRedirect =
    getHabitsRedirect(req) ?? getNonTasksWorkspaceRedirect(req);
  if (nonTasksWorkspaceRedirect) {
    propagateAuthCookies(authRes, nonTasksWorkspaceRedirect);
    return nonTasksWorkspaceRedirect;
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
      const redirectUrl = proxyAppUrl(
        req,
        `/${newPathSegments.join('/')}${req.nextUrl.search}`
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
        const isPersonal = await isActorPersonalWorkspace(
          appSession?.sub,
          potentialWorkspaceId
        );

        if (isPersonal) {
          // Construct the redirect URL replacing the workspace ID with 'personal'
          const newPathSegments = [...pathSegments];
          const wsIdIndex = hasLocaleInPath ? 1 : 0;
          newPathSegments[wsIdIndex] = 'personal';

          // Preserve query parameters
          const redirectUrl = proxyAppUrl(
            req,
            `/${newPathSegments.join('/')}${req.nextUrl.search}`
          );

          const personalRedirect = NextResponse.redirect(redirectUrl);
          propagateAuthCookies(authRes, personalRedirect);
          return personalRedirect;
        }
      }
    } catch {
      // Continue with normal flow if personal workspace resolution fails.
    }
  }

  // Handle authenticated users accessing the root path or root with locale.
  // Resolve the board here so the first visible response points directly to
  // the canonical board URL without rendering the task entrypoint first.
  const isRootPath = req.nextUrl.pathname === '/';
  const isLocaleRootPath =
    pathSegments.length === 1 &&
    supportedLocales.includes(pathSegments[0] as Locale);

  if (
    (isRootPath || isLocaleRootPath) &&
    !isRootRedirectExcluded(req.nextUrl.searchParams)
  ) {
    const entry = await resolveTasksRootEntry({
      auth: withForwardedInternalApiAuth(authRequestHeaders),
      locale: getLocale(req).locale,
      localePrefixed: isLocaleRootPath,
      search: req.nextUrl.search,
      requestHeaders: authRequestHeaders,
      requestSignal: req.signal,
    });
    const entryUrl = proxyAppUrl(req, entry.path);

    if (entry.kind === 'board') {
      const boardRedirect = NextResponse.redirect(entryUrl, 307);
      boardRedirect.headers.set(
        'Cache-Control',
        'private, no-store, max-age=0'
      );
      propagateAuthCookies(authRes, boardRedirect);
      return boardRedirect;
    }

    const fallbackRewrite = NextResponse.rewrite(entryUrl, {
      request: { headers: withPageRewrite(req, entryUrl) },
    });
    propagateAuthCookies(authRes, fallbackRewrite);
    return fallbackRewrite;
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
    '/((?!(?:_next/static|_next/image)(?:/|$)|(?:favicon\\.ico|robots\\.txt|sitemap\\.xml|site\\.webmanifest)$|offline\\.(?:html|css|js)$|serwist/sw\\.js(?:\\.map)?$|media/(?:(?:background|logos|logos/nova|logos/upskii|marketing/education|official-logos|sounds)/)?[^/]+\\.(?:svg|png|jpg|jpeg|pdf|gif|webp)$|[^/]+\\.(?:svg|png|jpg|jpeg|pdf|gif|webp)$).*)',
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
