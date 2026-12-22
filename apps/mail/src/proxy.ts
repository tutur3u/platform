import { match } from '@formatjs/intl-localematcher';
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
import { withAppBase } from '@tuturuuu/start-bridge/app-url';
import {
  guardApiProxyRequest,
  hasAuthenticatedBearerToken,
} from '@tuturuuu/utils/api-proxy-guard';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { getAllowedFirstPartyCorsOrigin } from '@tuturuuu/utils/first-party-cors';
import { setResponseCookies } from '@tuturuuu/utils/response-cookies';
import { isPersonalWorkspace } from '@tuturuuu/utils/workspace-helper';
import Negotiator from 'negotiator';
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
import { mailAttachmentUploadPayloadPolicy } from './lib/mail/attachment-upload-policy';
import { refuseCrossOriginMailWrite } from './lib/mail/write-origin';

const NOT_AVAILABLE_PATHS = [
  '/not-available',
  ...supportedLocales.map((locale) => `/${locale}/not-available`),
];
const AUTH_PUBLIC_PATHS = [
  ...PUBLIC_PATHS,
  '/login',
  ...supportedLocales.map((locale) => `/${locale}/login`),
  ...NOT_AVAILABLE_PATHS,
];
/** Public on both hosts; the mount's shared-session gate never applies. */
const MOUNTED_PUBLIC_PAGES = new Set(NOT_AVAILABLE_PATHS);

const authProxy = createCentralizedAuthProxy({
  canonicalOrigins: [BASE_URL],
  appSession: { sessionMode: 'supabase-first', targetApp: 'mail' },
  excludeRootPath: true,
  mfa: { enabled: false },
  publicPaths: AUTH_PUBLIC_PATHS,
  skipApiRoutes: true,
  webAppUrl: TTR_URL,
});
const LOCAL_AUTH_API_PREFIX = '/api/auth/';
const SIGNED_PROVIDER_WEBHOOK_PATHS = new Set([
  '/api/v1/webhooks/mail/cloudflare',
  '/api/v1/webhooks/mail/ses',
]);
const CORS_METHODS = 'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS';
const CORS_HEADERS =
  'authorization,content-type,x-requested-with,x-sdk-client,x-tuturuuu-client';

function getAllowedFirstPartyOrigin(origin: string | null) {
  return getAllowedFirstPartyCorsOrigin(origin);
}

function withMailApiCors(request: NextRequest, response: NextResponse) {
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

const mountedAuth = createMountedAppAuth({ targetApp: 'mail' });

async function handleProxy(req: NextRequest): Promise<NextResponse> {
  const refusedWrite = refuseCrossOriginMailWrite(req);
  if (refusedWrite) return withMailApiCors(req, refusedWrite);

  const mounted = mountedAuth.isMounted(req);
  const alternateMount =
    req.nextUrl.basePath === '/mail' && req.nextUrl.host === 'web.tutur3u.com';
  if (req.nextUrl.pathname.startsWith('/api')) {
    if (req.method === 'OPTIONS') {
      return withMailApiCors(req, new NextResponse(null, { status: 204 }));
    }

    if (SIGNED_PROVIDER_WEBHOOK_PATHS.has(req.nextUrl.pathname)) {
      return NextResponse.next();
    }

    const isLocalAuthApi = req.nextUrl.pathname.startsWith(
      LOCAL_AUTH_API_PREFIX
    );
    const hasBearerApiSession = hasAuthenticatedBearerToken(req.headers);
    const appSessionRefresh =
      alternateMount || isLocalAuthApi || hasBearerApiSession
        ? null
        : mounted
          ? await mountedAuth.resolveSession(req)
          : await refreshAppSessionForRequest(req, {
              sessionMode: 'supabase-first',
              targetApp: 'mail',
            });

    if (appSessionRefresh && !appSessionRefresh.ok) {
      return withMailApiCors(
        req,
        (mounted ? mountedSessionFailureResponse : appSessionFailureResponse)(
          req,
          appSessionRefresh.error,
          appSessionRefresh.response
        )
      );
    }

    const guardResponse = await guardApiProxyRequest(req, {
      prefixBase: 'proxy:mail:api',
      ...mailAttachmentUploadPayloadPolicy(req),
    });
    if (guardResponse) {
      if (appSessionRefresh) {
        propagateAuthCookies(appSessionRefresh.response, guardResponse);
      }
      return withMailApiCors(
        req,
        preserveMfaRecoveryCookies(req, guardResponse)
      );
    }

    return withMailApiCors(
      req,
      appSessionRefresh?.response ??
        (mounted || alternateMount
          ? NextResponse.next()
          : clearSupabaseAuthCookies(req, NextResponse.next()))
    );
  }

  const isVerifierPath = /^\/(?:en\/|vi\/)?verify-token\/?$/u.test(
    req.nextUrl.pathname
  );
  if (alternateMount) {
    if (req.method !== 'GET' && req.method !== 'HEAD')
      return new NextResponse(null, {
        status: 405,
        headers: { Allow: 'GET, HEAD', 'Cache-Control': 'private, no-store' },
      });
    const destination = new URL('https://tuturuuu.com');
    destination.pathname = withAppBase(req.nextUrl.pathname, '/mail');
    destination.search = req.nextUrl.search;
    if (isVerifierPath) destination.searchParams.delete('token');
    return NextResponse.redirect(destination, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }

  if (
    mounted &&
    req.method !== 'GET' &&
    req.method !== 'HEAD' &&
    isVerifierPath
  ) {
    return new NextResponse(null, {
      status: 405,
      headers: { Allow: 'GET, HEAD', 'Cache-Control': 'private, no-store' },
    });
  }

  const verifyTokenResponse = mounted
    ? null
    : await consumeVerifyTokenRequest(req, { locales: supportedLocales });
  if (verifyTokenResponse) {
    return verifyTokenResponse;
  }

  const authRes = mounted
    ? MOUNTED_PUBLIC_PAGES.has(req.nextUrl.pathname)
      ? NextResponse.next()
      : await mountedAuth.auth(req)
    : await authProxy(req);
  if (authRes.status >= 400) return authRes;

  if (authRes.headers.has('Location')) {
    return authRes;
  }

  const authRequestHeaders = getRequestHeadersWithResponseCookies(req, authRes);
  const authRequest = { headers: authRequestHeaders };
  const appSession = getAppSessionClaimsFromRequest(authRequest, {
    targetApp: 'mail',
  });
  const hasWebAppSession = hasWebAppSessionTokenFromRequest(authRequest);
  const hasSupabaseSession = hasSupportedSupabaseAuthCookie(authRequest);
  const hasSatelliteSession =
    mounted || hasSupabaseSession || Boolean(appSession && hasWebAppSession);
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

  if (!mounted && isLoginPath && hasSatelliteSession) {
    const nextPath = normalizeAuthRedirectPath(
      req.nextUrl.searchParams.get('next') ??
        req.nextUrl.searchParams.get('nextUrl'),
      req.nextUrl.origin,
      '/personal/inbox'
    );
    const loginResponse = NextResponse.redirect(
      new URL(withAppBase(nextPath, req.nextUrl.basePath), req.nextUrl.origin)
    );
    const loginRedirect = clearSupabaseAuthCookies(req, loginResponse);
    propagateAuthCookies(authRes, loginRedirect);
    return loginRedirect;
  }

  if (pathSegments.length >= 1) {
    if (
      pathSegments[0] &&
      supportedLocales.includes(pathSegments[0] as Locale)
    ) {
      hasLocaleInPath = true;
      const candidate = pathSegments[1];
      if (isRootWorkspaceSegment(candidate)) {
        potentialWorkspaceId = ROOT_WORKSPACE_ID;
      } else if (candidate && uuidRegex.test(candidate)) {
        potentialWorkspaceId = candidate;
      }
    } else if (pathSegments[0]) {
      if (isRootWorkspaceSegment(pathSegments[0])) {
        potentialWorkspaceId = ROOT_WORKSPACE_ID;
      } else if (uuidRegex.test(pathSegments[0])) {
        potentialWorkspaceId = pathSegments[0];
      }
    }
  }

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

  if (potentialWorkspaceId && hasSatelliteSession) {
    try {
      const personal = await isPersonalWorkspace(potentialWorkspaceId);

      if (personal) {
        const newPathSegments = [...pathSegments];
        const wsIdIndex = hasLocaleInPath ? 1 : 0;
        newPathSegments[wsIdIndex] = 'personal';

        const redirectUrl = new URL(
          withAppBase(`/${newPathSegments.join('/')}`, req.nextUrl.basePath),
          req.nextUrl.origin
        );
        redirectUrl.search = req.nextUrl.search;

        const personalRedirect = NextResponse.redirect(redirectUrl);
        propagateAuthCookies(authRes, personalRedirect);
        return personalRedirect;
      }
    } catch {
      // Keep the request on the original workspace path if the lookup fails.
    }
  }

  const isRootPath = req.nextUrl.pathname === '/';
  const isLocaleRootPath =
    pathSegments.length === 1 &&
    supportedLocales.includes(pathSegments[0] as Locale);

  const isPersonalIndex =
    pathSegments[loginSegmentIndex] === 'personal' &&
    pathSegments.length === loginSegmentIndex + 1;

  const skipWorkspaceRedirect = req.nextUrl.searchParams.has('no-redirect');
  const isHashNavigation = req.nextUrl.searchParams.has('hash-nav');
  const isMultiAccountFlow = req.nextUrl.searchParams.has('multiAccount');

  if (
    (isRootPath || isLocaleRootPath || isPersonalIndex) &&
    !skipWorkspaceRedirect &&
    !isHashNavigation &&
    !isMultiAccountFlow &&
    hasSatelliteSession
  ) {
    const redirectUrl = req.nextUrl.clone();
    redirectUrl.pathname =
      loginSegmentIndex === 1 && pathSegments[0] !== defaultLocale
        ? `/${pathSegments[0]}/personal/inbox`
        : '/personal/inbox';
    const inboxRedirect = NextResponse.redirect(redirectUrl);
    propagateAuthCookies(authRes, inboxRedirect);
    if (loginSegmentIndex === 1)
      setResponseCookies(inboxRedirect, [
        {
          name: LOCALE_COOKIE_NAME,
          path: '/',
          sameSite: 'lax',
          value: pathSegments[0] ?? defaultLocale,
        },
      ]);
    return inboxRedirect;
  }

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
    '/((?!(?:_next/static|_next/image|serwist|monitoring|\\.well-known)(?:/|$)|(?:favicon\\.ico|robots\\.txt|sitemap\\.xml|site\\.webmanifest|manifest\\.webmanifest|sw\\.js(?:\\.map)?)$|[^/]+\\.(?:svg|png|jpg|jpeg|mp3|wav|ogg|m4a|pdf|gif|webp)$).*)',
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
  cookie: string | null;
  locale: Locale | null;
  pathname: string | null;
} => {
  const rawLocaleFromPathname = req.nextUrl.pathname.split('/')[1] || '';
  const rawLocaleFromCookie = req.cookies.get(LOCALE_COOKIE_NAME)?.value || '';
  const localeFromPathname = getSupportedLocale(rawLocaleFromPathname);
  const localeFromCookie = getSupportedLocale(rawLocaleFromCookie);

  return {
    cookie: localeFromCookie,
    locale: localeFromPathname || localeFromCookie,
    pathname: localeFromPathname,
  };
};

const getDefaultLocale = (req: NextRequest): { locale: Locale } => {
  const headers = {
    'accept-language': req.headers.get('accept-language') ?? 'en-US,en;q=0.5',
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

  let detectedLocale: string;
  try {
    detectedLocale = match(
      languages.length > 0 ? languages : [defaultLocale],
      supportedLocales,
      defaultLocale
    );
  } catch {
    detectedLocale = defaultLocale;
  }

  return {
    locale: supportedLocales.includes(detectedLocale as Locale)
      ? (detectedLocale as Locale)
      : defaultLocale,
  };
};

const getLocale = (
  req: NextRequest
): {
  cookie: string | null;
  default: boolean;
  locale: string;
  pathname: string | null;
} => {
  const { cookie, locale: existingLocale, pathname } = getExistingLocale(req);

  if (existingLocale) {
    return {
      cookie,
      default: false,
      locale: existingLocale,
      pathname,
    };
  }

  const { locale } = getDefaultLocale(req);

  return {
    cookie,
    default: true,
    locale,
    pathname,
  };
};

const handleLocale = ({ req }: { req: NextRequest }): NextResponse => {
  const { locale, pathname } = getLocale(req);

  const nextIntlMiddleware = createIntlMiddleware({
    alternateLinks: false,
    defaultLocale: locale as Locale,
    localeDetection: false,
    localePrefix: req.nextUrl.basePath && pathname ? 'always' : 'as-needed',
    locales: supportedLocales,
  });

  return nextIntlMiddleware(req);
};
