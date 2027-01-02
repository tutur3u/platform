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
  createMountedAppAuth,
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
import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import {
  getPermissions,
  getWorkspaces,
  isPersonalWorkspace,
} from '@tuturuuu/utils/workspace-helper';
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
  hasCmsEditPermission,
  hasRootExternalProjectsAdminPermission,
  resolveWorkspaceExternalProjectBinding,
} from './lib/external-projects/access';

type JoinedWorkspace = NonNullable<
  Awaited<ReturnType<typeof getWorkspaces>>
>[number];

// Create the centralized auth middleware
// MFA is disabled because satellite apps delegate auth to the web app.
// Sessions here are created via cross-app tokens that already require aal2 on web.
const authProxy = createCentralizedAuthProxy({
  canonicalOrigins: [BASE_URL],
  appSession: { sessionMode: 'supabase-first', targetApp: 'cms' },
  webAppUrl: TTR_URL,
  publicPaths: PUBLIC_PATHS,
  skipApiRoutes: true,
  excludeRootPath: true,
  isPublicPath: (pathname) => {
    const pathSegments = pathname.split('/').filter(Boolean);
    const firstSegment = pathSegments[0];
    const hasLocalePrefix =
      firstSegment && supportedLocales.includes(firstSegment as Locale);
    const unlocalizedPath = `/${pathSegments
      .slice(hasLocalePrefix ? 1 : 0)
      .join('/')}`;

    return unlocalizedPath.startsWith('/play/');
  },
  mfa: { enabled: false },
});
const LOCAL_AUTH_API_PREFIX = '/api/auth/';

const mountedAuth = createMountedAppAuth({ targetApp: 'cms' });

async function handleProxy(req: NextRequest): Promise<NextResponse> {
  const mounted = mountedAuth.isMounted(req);
  if (
    mounted &&
    [
      '/api/auth/refresh-app-session',
      '/api/auth/verify-app-token',
      '/api/auth/logout',
    ].includes(req.nextUrl.pathname)
  )
    return NextResponse.json(
      { error: 'The shared session is managed by Web' },
      { status: 409 }
    );
  if (req.nextUrl.pathname.startsWith('/api')) {
    const isLocalAuthApi = req.nextUrl.pathname.startsWith(
      LOCAL_AUTH_API_PREFIX
    );
    // Build metadata is intentionally public. Only opaque workspace-key shapes
    // choose machine transport; a JWT shape is never proof of authentication.
    const isBuildInfoRead =
      req.nextUrl.pathname === '/api/build-info' &&
      (req.method === 'GET' || req.method === 'HEAD');
    const hasMachineKey = /^Bearer\s+ttr_(?!app_)[A-Za-z0-9_-]+$/i.test(
      req.headers.get('authorization')?.trim() ?? ''
    );
    if (isBuildInfoRead || hasMachineKey) {
      // Remove ambient identities from BOTH the guard and downstream handlers.
      // An invalid key must not fall back to a valid browser cookie; an expired
      // cookie must not block independently verified machine credentials.
      for (const cookie of req.cookies.getAll())
        req.cookies.delete(cookie.name);
      req.headers.delete('cookie');
      if (isBuildInfoRead) req.headers.delete('authorization');
    }
    const appSessionRefresh =
      isLocalAuthApi || isBuildInfoRead || hasMachineKey
        ? null
        : mounted
          ? await mountedAuth.resolveSession(req)
          : await refreshAppSessionForRequest(req, {
              sessionMode: 'supabase-first',
              targetApp: 'cms',
            });

    if (appSessionRefresh && !appSessionRefresh.ok) {
      return appSessionFailureResponse(
        req,
        appSessionRefresh.error,
        appSessionRefresh.response
      );
    }

    const guardResponse = await guardApiProxyRequest(req, {
      prefixBase: 'proxy:cms:api',
    });
    if (guardResponse) {
      if (appSessionRefresh) {
        propagateAuthCookies(appSessionRefresh.response, guardResponse);
      }
      return preserveMfaRecoveryCookies(req, guardResponse);
    }

    if (isBuildInfoRead || hasMachineKey)
      return NextResponse.next({ request: { headers: req.headers } });

    return (
      appSessionRefresh?.response ??
      (mounted
        ? NextResponse.next()
        : clearSupabaseAuthCookies(req, NextResponse.next()))
    );
  }

  const verifyTokenResponse = mounted
    ? null
    : await consumeVerifyTokenRequest(req, { locales: supportedLocales });
  if (verifyTokenResponse) {
    return verifyTokenResponse;
  }

  // Handle authentication and MFA with the centralized middleware
  const authRes = mounted
    ? /^\/(?:en\/|vi\/)?play\//u.test(req.nextUrl.pathname)
      ? NextResponse.next()
      : await mountedAuth.auth(req)
    : await authProxy(req);
  if (authRes.status >= 400) return authRes;

  // If the auth middleware returned a redirect response, return it
  if (authRes.headers.has('Location')) {
    return authRes;
  }

  const authRequestHeaders = getRequestHeadersWithResponseCookies(req, authRes);
  const authRequest = { headers: authRequestHeaders };
  const appSession = getAppSessionClaimsFromRequest(authRequest, {
    targetApp: 'cms',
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
      const redirectUrl = new URL(
        withAppBase(`/${newPathSegments.join('/')}`, req.nextUrl.basePath),
        req.nextUrl.origin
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
            req.nextUrl.origin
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
  // Redirect to their default accessible CMS workspace or the root admin surface.
  const isRootPath = req.nextUrl.pathname === '/';
  const isLocaleRootPath =
    pathSegments.length === 1 &&
    supportedLocales.includes(pathSegments[0] as Locale);
  const localePrefix =
    isLocaleRootPath && pathSegments[0] ? `/${pathSegments[0]}` : '';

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
      if (!appSession) {
        const defaultWorkspace = await getCurrentUserDefaultWorkspace(
          withForwardedInternalApiAuth(authRequestHeaders)
        );

        if (defaultWorkspace) {
          const target = defaultWorkspace.personal
            ? 'personal'
            : defaultWorkspace.id === ROOT_WORKSPACE_ID
              ? 'internal'
              : defaultWorkspace.id;
          const redirectUrl = new URL(
            withAppBase(`${localePrefix}/${target}`, req.nextUrl.basePath),
            req.nextUrl.origin
          );
          const wsRedirect = NextResponse.redirect(redirectUrl);
          propagateAuthCookies(authRes, wsRedirect);
          return wsRedirect;
        }

        const fallbackUrl = new URL(
          withAppBase(`${localePrefix}/no-access`, req.nextUrl.basePath),
          req.nextUrl.origin
        );
        const fallbackRedirect = NextResponse.redirect(fallbackUrl);
        propagateAuthCookies(authRes, fallbackRedirect);
        return fallbackRedirect;
      }

      const appSessionUser = {
        email: appSession.email ?? null,
        id: appSession.sub,
      };
      const [defaultWorkspace, joinedWorkspaces, rootPermissions] =
        await Promise.all([
          getCurrentUserDefaultWorkspace(
            withForwardedInternalApiAuth(authRequestHeaders)
          ),
          getWorkspaces({ useAdmin: true, user: appSessionUser }),
          getPermissions({ user: appSessionUser, wsId: ROOT_WORKSPACE_ID }),
        ]);

      const isRootAdmin =
        hasRootExternalProjectsAdminPermission(rootPermissions);
      const accessibleWorkspaces = (
        await Promise.all(
          (joinedWorkspaces ?? []).map(async (workspace) => {
            if (workspace.id === ROOT_WORKSPACE_ID) {
              return isRootAdmin ? workspace : null;
            }

            const [binding, workspacePermissions] = await Promise.all([
              // One workspace that cannot be read must not close the others.
              resolveWorkspaceExternalProjectBinding(workspace.id).catch(
                (error: unknown) => {
                  console.error('Could not read a CMS binding', error);
                  return null;
                }
              ),
              getPermissions({ user: appSessionUser, wsId: workspace.id }),
            ]);

            const canAccessWorkspace =
              binding?.enabled &&
              Boolean(binding.canonical_project) &&
              (hasCmsEditPermission(workspacePermissions) || isRootAdmin);

            return canAccessWorkspace ? workspace : null;
          })
        )
      ).filter((workspace): workspace is JoinedWorkspace => workspace !== null);

      const preferredWorkspace =
        accessibleWorkspaces.find(
          (workspace) => workspace.id === defaultWorkspace?.id
        ) ??
        accessibleWorkspaces.find(
          (workspace) => workspace.id !== ROOT_WORKSPACE_ID
        ) ??
        accessibleWorkspaces[0] ??
        null;

      if (preferredWorkspace) {
        const target = preferredWorkspace.personal
          ? 'personal'
          : preferredWorkspace.id === ROOT_WORKSPACE_ID
            ? 'internal'
            : preferredWorkspace.id;
        const redirectUrl = new URL(
          withAppBase(`${localePrefix}/${target}`, req.nextUrl.basePath),
          req.nextUrl.origin
        );
        const wsRedirect = NextResponse.redirect(redirectUrl);
        propagateAuthCookies(authRes, wsRedirect);
        return wsRedirect;
      }

      const fallbackUrl = new URL(
        withAppBase(
          `${localePrefix}${isRootAdmin ? '/internal/projects' : '/no-access'}`,
          req.nextUrl.basePath
        ),
        req.nextUrl.origin
      );
      const fallbackRedirect = NextResponse.redirect(fallbackUrl);
      propagateAuthCookies(authRes, fallbackRedirect);
      return fallbackRedirect;
    } catch (error) {
      console.error('Error handling root path redirect:', error);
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
    '/((?!(?:_next/static|_next/image|monitoring)(?:/|$)|(?:favicon\\.ico|robots\\.txt|sitemap\\.xml|site\\.webmanifest)$|[^/]+\\.(?:svg|png|jpg|jpeg|pdf|gif|webp)$).*)',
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
