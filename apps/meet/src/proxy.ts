import { match } from '@formatjs/intl-localematcher';
import { MEET_AUDIO_REQUEST_MAX_BYTES } from '@tuturuuu/ai/meetings/audio-contract';
import {
  APP_SESSION_COOKIE_NAME,
  clearSupabaseAuthCookies,
  getAppSessionClaimsFromRequest,
  hasSupportedSupabaseAuthCookie,
  hasWebAppSessionTokenFromRequest,
  WEB_APP_SESSION_COOKIE_NAME,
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
  withRequestBasePath,
} from '@tuturuuu/auth/proxy';
import { mountedSessionFailureResponse } from '@tuturuuu/auth/proxy/mounted-failure';
import {
  forwardedRequestInit,
  toNextRequest,
} from '@tuturuuu/start-bridge/proxy-bridge';
import { copySettingsDialogParams } from '@tuturuuu/ui/hooks/settings-dialog-url';
import { meetChatFileProxyLimit } from '@tuturuuu/meet-core/features/call/lib/chat-attachment-policy';
import { MEET_CANONICAL_ORIGIN } from '@tuturuuu/utils/meet-url';
import { resolveMeetGuestRateLimitActor } from '@tuturuuu/meet-core/features/call/lib/guest-rate-limit-actor';
import {
  guardApiProxyRequest,
  type ProxyRoutePolicy,
} from '@tuturuuu/utils/api-proxy-guard';
import { isAppCoordinationToken } from '@tuturuuu/utils/app-coordination-token';
import { isMeetQaCliRequest } from '@tuturuuu/utils/meet-qa-operator-contract';
import { isTrustedMeetRoomDeliveryRequest } from '@tuturuuu/utils/realtime-service-ticket';
import Negotiator from 'negotiator';
import { type NextRequest, NextResponse } from 'next/server';
import createIntlMiddleware from 'next-intl/middleware';
import {
  BASE_URL,
  LOCALE_COOKIE_NAME,
  PUBLIC_PATHS,
  TTR_URL,
} from './constants/common';
import {
  clearMeetInvite,
  normalizeMeetInvite,
  pendingMeetInvite,
  rememberMeetInvite,
} from './features/call/lib/invite-continuation';
import { guestAdmissionProxyPolicies } from './lib/guest-admission-proxy-policies';
import { meetingLinkRedirect } from './lib/meeting-link-redirect';
import { defaultLocale, type Locale, supportedLocales } from './i18n/routing';
import {
  isLegacyMeetAiApi,
  LEGACY_MEET_AI_API_BODY,
  LEGACY_MEET_AI_API_HEADERS,
} from './lib/legacy-meet-ai-api';

const AUTH_PUBLIC_PATHS = [
  ...PUBLIC_PATHS,
  '/login',
  '/native-collaboration',
  ...supportedLocales.map((locale) => `/${locale}/native-collaboration`),
  ...supportedLocales.map((locale) => `/${locale}/login`),
];
const publicCallbackLocale = createIntlMiddleware({
  locales: supportedLocales,
  defaultLocale,
  localeDetection: false,
  localePrefix: 'as-needed',
});
const LEGACY_PLAN_ID_PATTERN = /^[0-9a-f]{32}$/iu;
const EVENT_ROOM_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const MEET_AI_CHUNKS_PATH = /^\/api\/meet-ai\/[^/]+\/[^/]+\/chunks$/u;

const qaCliProxyPolicy: ProxyRoutePolicy = {
  key: 'meet-qa-cli',
  matches: () => true,
  sharedEgressAggregate: 1,
  rateLimits: {
    get: [],
    mutate: [
      { window: 'minute', duration: '1 m', limit: 8 },
      { window: 'hour', duration: '1 h', limit: 60 },
    ],
  },
};

function meetAiAudioProxyPayloadLimit(req: NextRequest): number | undefined {
  if (
    (req.headers.get('x-meet-audio-batch') === '1' ||
      req.nextUrl.searchParams.get('audioBatch') === '1') &&
    (req.headers.get('authorization') ||
      hasSupportedSupabaseAuthCookie(req) ||
      isAppCoordinationToken(req.cookies.get(APP_SESSION_COOKIE_NAME)?.value) ||
      isAppCoordinationToken(
        req.cookies.get(WEB_APP_SESSION_COOKIE_NAME)?.value
      ))
  ) {
    return MEET_AUDIO_REQUEST_MAX_BYTES;
  }
  return undefined;
}

function getPathSegments(pathname: string) {
  return pathname.split('/').filter(Boolean);
}

function isLocaleSegment(segment: string | undefined): segment is Locale {
  return Boolean(segment && supportedLocales.includes(segment as Locale));
}

function getPathSegmentsWithoutLocale(pathname: string) {
  const segments = getPathSegments(pathname);
  return isLocaleSegment(segments[0]) ? segments.slice(1) : segments;
}

function isPublicLegacyPlanPath(pathname: string) {
  const segments = getPathSegmentsWithoutLocale(pathname);
  return (
    segments.length === 1 &&
    typeof segments[0] === 'string' &&
    LEGACY_PLAN_ID_PATTERN.test(segments[0])
  );
}

/** Persistent event links resolve their own access (`/e/<slug>`). */
function isPublicEventRoomPath(segments: string[]) {
  return (
    segments.length === 2 &&
    segments[0] === 'e' &&
    typeof segments[1] === 'string' &&
    EVENT_ROOM_SLUG_PATTERN.test(segments[1])
  );
}

function isPublicMeetPath(pathname: string) {
  const segments = getPathSegmentsWithoutLocale(pathname);
  return (
    (segments.length === 1 && segments[0] === 'og') ||
    isPublicEventRoomPath(segments) ||
    isPublicLegacyPlanPath(pathname) ||
    !!normalizeMeetInvite(pathname) ||
    (pathname.endsWith('/preview') &&
      !!normalizeMeetInvite(pathname.slice(0, -8)))
  );
}

function isRootPathOrLocaleRoot(pathname: string) {
  const segments = getPathSegments(pathname);
  return (
    segments.length === 0 ||
    (segments.length === 1 && isLocaleSegment(segments[0]))
  );
}

/**
 * A signed-in visit to `/` (or `/{locale}`) always 307s to the personal
 * meetings list below, so a verified sign-in that would land on the root goes
 * straight there and skips that browser hop. Only the success target changes:
 * a failed verification still falls back to `/`, a request without a token
 * keeps its target, and a pending room invite still wins at the root.
 */
function withDirectVerifyTarget(req: NextRequest) {
  const verifySegments = getPathSegmentsWithoutLocale(req.nextUrl.pathname);
  if (
    verifySegments.length !== 1 ||
    verifySegments[0] !== 'verify-token' ||
    !req.nextUrl.searchParams.get('token') ||
    pendingMeetInvite(req)
  )
    return req;
  const nextPath = new URL(
    normalizeAuthRedirectPath(
      req.nextUrl.searchParams.get('nextUrl'),
      req.nextUrl.origin,
      '/'
    ),
    req.nextUrl.origin
  ).pathname;
  if (!isRootPathOrLocaleRoot(nextPath)) return req;
  const locale = getPathSegments(nextPath)[0];
  const url = req.nextUrl.clone();
  url.searchParams.set(
    'nextUrl',
    `${isLocaleSegment(locale) ? `/${locale}` : ''}/personal/meetings`
  );
  return toNextRequest(
    url,
    forwardedRequestInit(req, req.headers),
    req.nextUrl.basePath
  );
}

// Create the centralized auth middleware
// MFA is disabled because satellite apps delegate auth to the web app.
// Sessions here are created via cross-app tokens that already require aal2 on web.
const authProxy = createCentralizedAuthProxy({
  canonicalOrigins: [BASE_URL],
  appSession: { sessionMode: 'supabase-first', targetApp: 'meet' },
  webAppUrl: TTR_URL,
  publicPaths: AUTH_PUBLIC_PATHS,
  skipApiRoutes: true,
  excludeRootPath: true,
  isPublicPath: isPublicMeetPath,
  mfa: { enabled: false },
});
const LOCAL_AUTH_API_PREFIX = '/api/auth/';

/**
 * Redirects the pre-2026-08 URL shapes.
 *
 * Meet moved workspace routes off the `/workspace` prefix to match every other
 * satellite, rooms to `/r/<code>`, and public plans under `/plans` so the bare
 * `/<wsId>` segment could be freed. Shared plan links and bookmarks predate all
 * of that, so the old shapes are permanently redirected rather than dropped.
 */
function getLegacyPathRedirect(pathname: string): string | null {
  const segments = getPathSegments(pathname);
  const locale = isLocaleSegment(segments[0]) ? segments[0] : null;
  const rest = locale ? segments.slice(1) : segments;
  const prefix = locale ? `/${locale}` : '';

  if (rest[0] === 'workspace' && rest.length > 1) {
    const path = `${prefix}/${rest.slice(1).join('/')}`;
    return rest.length === 2 ? `${path}/meetings` : path;
  }
  // /call/<wsId>/<meetingId> and /join/<code> both became /r/<code>.
  if (rest[0] === 'call' && rest.length === 3) {
    return `${prefix}/r/${rest[2]}`;
  }
  if (rest[0] === 'join' && rest.length === 2) {
    return `${prefix}/r/${rest[1]}`;
  }
  // A bare 32-hex segment is a legacy Tuturuuu Meet plan id.
  if (rest.length === 1 && rest[0] && LEGACY_PLAN_ID_PATTERN.test(rest[0])) {
    return `${prefix}/plans/${rest[0]}`;
  }
  return null;
}

/**
 * Redirects that depend on the visitor's session (signed-in login bounce,
 * pending invite resume, home to personal meetings) must never be cached.
 */
function sessionRedirect(url: URL): NextResponse {
  const response = NextResponse.redirect(url);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

async function handleProxy(req: NextRequest): Promise<NextResponse> {
  const mounted = Boolean(req.nextUrl.basePath);
  const clearRootCookies = (response: NextResponse) =>
    mounted ? response : clearSupabaseAuthCookies(req, response);
  // Launcher workspace context is implicit. Explicit Meet workspace links and
  // room/plan invitations retain their destinations.
  const entry = getPathSegmentsWithoutLocale(req.nextUrl.pathname);
  const hasWorkspaceSlug =
    entry[0] === 'personal' ||
    entry[0] === 'internal' ||
    /^[0-9a-f-]{36}$/iu.test(entry[0] ?? '');
  const isWorkspaceEntry =
    entry.length === 0 ||
    (hasWorkspaceSlug &&
      (entry.length === 1 ||
        (entry.length === 2 && entry[1] === 'meetings'))) ||
    (entry[0] === 'workspace' &&
      (entry.length === 2 || (entry.length === 3 && entry[2] === 'meetings')));
  if (
    req.nextUrl.searchParams.get('source') === 'sidebar-apps' &&
    isWorkspaceEntry
  ) {
    const url = req.nextUrl.clone();
    const locale = getPathSegments(req.nextUrl.pathname)[0];
    url.pathname = `${isLocaleSegment(locale) ? `/${locale}` : ''}/personal/meetings`;
    url.searchParams.delete('source');
    return NextResponse.redirect(url);
  }

  const legacyPath = getLegacyPathRedirect(req.nextUrl.pathname);
  if (legacyPath) {
    return NextResponse.redirect(
      new URL(
        withRequestBasePath(req, `${legacyPath}${req.nextUrl.search}`),
        req.nextUrl
      ),
      308
    );
  }

  if (req.nextUrl.pathname.startsWith('/api')) {
    if (isLegacyMeetAiApi(req.nextUrl.pathname))
      return NextResponse.json(LEGACY_MEET_AI_API_BODY, {
        status: 403,
        headers: LEGACY_MEET_AI_API_HEADERS,
      });
    // The bridge exposes the pathname without the mount base, just like Next.
    const isMeetAiChunksUpload =
      req.method === 'POST' && MEET_AI_CHUNKS_PATH.test(req.nextUrl.pathname);
    const maxPayloadBytes =
      meetChatFileProxyLimit(req.method, req.nextUrl.pathname) ??
      (isMeetAiChunksUpload ? meetAiAudioProxyPayloadLimit(req) : undefined);
    const isLocalAuthApi = req.nextUrl.pathname.startsWith(
      LOCAL_AUTH_API_PREFIX
    );
    // Build identity is public metadata; all other API admission is unchanged.
    const isPublicBuildInfo =
      req.method === 'GET' && req.nextUrl.pathname === '/api/build-info';
    // The room's outbox and chat-upload cleanup are signed service calls.
    const isSelfOutboxDelivery = isTrustedMeetRoomDeliveryRequest(
      req.nextUrl.pathname,
      req.headers,
      req.method
    );
    const verifyQaCliOnWeb = isMeetQaCliRequest(
      req.nextUrl.pathname,
      req.method,
      req.headers
    );
    const appSessionRefresh =
      verifyQaCliOnWeb ||
      isLocalAuthApi ||
      isPublicBuildInfo ||
      isSelfOutboxDelivery ||
      (mounted && !hasSupportedSupabaseAuthCookie(req))
        ? null
        : await refreshAppSessionForRequest(req, {
            sessionMode: mounted ? 'supabase-only' : 'supabase-first',
            targetApp: 'meet',
          });

    if (appSessionRefresh && !appSessionRefresh.ok) {
      const failure = mounted
        ? mountedSessionFailureResponse
        : appSessionFailureResponse;
      return failure(req, appSessionRefresh.error, appSessionRefresh.response);
    }

    // The QA handler owns CLI verification through Web. Keep proxy request
    // limits under the anonymous partition and leave the routed request intact.
    let guardRequest = req;
    if (verifyQaCliOnWeb) {
      const headers = new Headers(req.headers);
      headers.delete('authorization');
      headers.delete('cookie');
      guardRequest = toNextRequest(
        req.url,
        forwardedRequestInit(req.clone(), headers),
        req.nextUrl.basePath
      );
    }
    const guardResponse = await guardApiProxyRequest(guardRequest, {
      prefixBase: 'proxy:meet:api',
      additionalRoutePolicies: verifyQaCliOnWeb
        ? [qaCliProxyPolicy]
        : guestAdmissionProxyPolicies,
      maxPayloadBytes,
      rateLimitBeforeBody:
        isMeetAiChunksUpload ||
        guestAdmissionProxyPolicies.some((policy) => policy.matches(req)),
      // The web app session is the shared-origin platform session.
      sessionActorTargetApps: ['meet', 'web'],
      // A verified guest cookie gives that guest its own bounded budget.
      resolveGuestActor: resolveMeetGuestRateLimitActor,
    });
    if (guardResponse) {
      if (appSessionRefresh) {
        propagateAuthCookies(appSessionRefresh.response, guardResponse);
      }
      return preserveMfaRecoveryCookies(req, guardResponse);
    }

    return appSessionRefresh?.response ?? clearRootCookies(NextResponse.next());
  }

  // Shared and short meeting links open the room lobby; /r/ applies its own
  // sign-in, guest admission and host approval. API routes are handled above,
  // and data requests (`/_next/data/<build>/...`, which NextRequest reports
  // without that prefix) keep their own path.
  const roomPath =
    (req.method === 'GET' || req.method === 'HEAD') &&
    req.nextUrl.buildId === undefined
      ? meetingLinkRedirect(req.nextUrl.pathname, req.nextUrl.searchParams)
      : null;
  if (roomPath) {
    return NextResponse.redirect(
      new URL(withRequestBasePath(req, roomPath), req.nextUrl),
      307
    );
  }

  if (
    (req.method === 'GET' || req.method === 'HEAD') &&
    !mounted &&
    PUBLIC_PATHS.includes(req.nextUrl.pathname) &&
    !req.nextUrl.searchParams.has('token')
  ) {
    return publicCallbackLocale(req);
  }

  const verifyTokenResponse = await consumeVerifyTokenRequest(
    withDirectVerifyTarget(req),
    {
      locales: supportedLocales,
      ...(mounted && {
        mountedSession: {
          mode: 'supabase-only',
          nextUrlScope: 'app-relative',
          targetApp: 'meet',
          webAppUrl: MEET_CANONICAL_ORIGIN,
        },
      }),
    }
  );
  if (verifyTokenResponse) {
    return verifyTokenResponse;
  }

  // Handle authentication and MFA with the centralized middleware
  const mountedSession =
    mounted && hasSupportedSupabaseAuthCookie(req)
      ? await refreshAppSessionForRequest(req, {
          sessionMode: 'supabase-only',
          targetApp: 'meet',
        })
      : null;
  if (
    mountedSession &&
    !mountedSession.ok &&
    mountedSession.error !== 'Shared session unavailable'
  ) {
    return mountedSessionFailureResponse(
      req,
      mountedSession.error,
      mountedSession.response
    );
  }
  const pathname = req.nextUrl.pathname;
  const mountedLogin =
    mounted && getPathSegmentsWithoutLocale(pathname).join('/') === 'login';
  const mountedPublic =
    isRootPathOrLocaleRoot(pathname) ||
    AUTH_PUBLIC_PATHS.includes(pathname) ||
    isPublicMeetPath(pathname);
  if (mounted && (mountedLogin || (!mountedPublic && !mountedSession?.ok))) {
    const next = mountedLogin
      ? (req.nextUrl.searchParams.get('next') ??
        req.nextUrl.searchParams.get('nextUrl'))
      : `${pathname}${req.nextUrl.search}`;
    const path = normalizeAuthRedirectPath(next, MEET_CANONICAL_ORIGIN, '/');
    if (mountedSession?.ok && req.nextUrl.searchParams.get('refresh') !== '1') {
      const response = sessionRedirect(
        new URL(withRequestBasePath(req, path), MEET_CANONICAL_ORIGIN)
      );
      propagateAuthCookies(mountedSession.response, response);
      return response;
    }
    const verify = new URL(
      withRequestBasePath(req, '/verify-token'),
      MEET_CANONICAL_ORIGIN
    );
    verify.searchParams.set('nextUrl', path);
    const login = new URL('/login', MEET_CANONICAL_ORIGIN);
    login.searchParams.set('returnUrl', verify.toString());
    return rememberMeetInvite(req, sessionRedirect(login));
  }
  const authRes = mounted
    ? mountedSession?.ok
      ? mountedSession.response
      : NextResponse.next()
    : await authProxy(req);
  if (authRes.status >= 400) return authRes;

  // If the auth middleware returned a redirect response, return it
  if (authRes.headers.has('Location')) {
    return rememberMeetInvite(req, authRes);
  }

  const authRequestHeaders = getRequestHeadersWithResponseCookies(req, authRes);
  const authRequest = { headers: authRequestHeaders };
  const appSession = getAppSessionClaimsFromRequest(authRequest, {
    targetApp: 'meet',
  });
  const hasWebAppSession = hasWebAppSessionTokenFromRequest(authRequest);
  const hasSupabaseSession = hasSupportedSupabaseAuthCookie(authRequest);
  const hasSatelliteSession = mounted
    ? mountedSession?.ok
    : hasSupabaseSession || Boolean(appSession && hasWebAppSession);
  const pathSegments = getPathSegments(req.nextUrl.pathname);
  const loginSegmentIndex = isLocaleSegment(pathSegments[0]) ? 1 : 0;
  const isLoginPath = pathSegments[loginSegmentIndex] === 'login';

  if (isLoginPath && hasSatelliteSession) {
    const nextPath = normalizeAuthRedirectPath(
      req.nextUrl.searchParams.get('next') ??
        req.nextUrl.searchParams.get('nextUrl'),
      req.nextUrl.origin,
      '/'
    );
    const loginRedirect = clearRootCookies(
      sessionRedirect(new URL(withRequestBasePath(req, nextPath), req.nextUrl))
    );
    propagateAuthCookies(authRes, loginRedirect);
    return loginRedirect;
  }

  const pendingInvite = pendingMeetInvite(req);
  if (
    hasSatelliteSession &&
    pendingInvite &&
    isRootPathOrLocaleRoot(req.nextUrl.pathname)
  ) {
    const response = clearMeetInvite(
      sessionRedirect(
        new URL(withRequestBasePath(req, pendingInvite), req.nextUrl)
      ),
      req.nextUrl.basePath
    );
    propagateAuthCookies(authRes, response);
    return response;
  }

  if (isRootPathOrLocaleRoot(req.nextUrl.pathname) && hasSatelliteSession) {
    const locale = getPathSegments(req.nextUrl.pathname)[0];
    const target = new URL(
      withRequestBasePath(
        req,
        `${isLocaleSegment(locale) ? `/${locale}` : ''}/personal/meetings`
      ),
      req.nextUrl
    );
    copySettingsDialogParams(req.nextUrl.searchParams, target.searchParams);
    const wsRedirect = sessionRedirect(target);
    propagateAuthCookies(authRes, wsRedirect);
    return wsRedirect;
  }

  // Continue with locale handling
  const localeRes = handleLocale({ req });
  propagateAuthCookies(authRes, localeRes);
  if (hasSatelliteSession && normalizeMeetInvite(req.nextUrl.pathname))
    clearMeetInvite(localeRes, req.nextUrl.basePath);
  if (!hasSatelliteSession) rememberMeetInvite(req, localeRes);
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
} => {
  // Get browser languages
  const headers = {
    'accept-language': req.headers.get('accept-language') ?? 'en-US,en;q=0.5',
  };

  const languages = new Negotiator({ headers }).languages().flatMap((range) => {
    try {
      return Intl.getCanonicalLocales(range);
    } catch (error) {
      if (error instanceof RangeError) return [];
      throw error;
    }
  });
  const detectedLocale = match(languages, supportedLocales, defaultLocale);

  return {
    locale: supportedLocales.includes(detectedLocale as Locale)
      ? (detectedLocale as Locale)
      : defaultLocale,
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
  const isPrefixedPublicLogin = supportedLocales.some(
    (locale) => req.nextUrl.pathname === `/${locale}/login`
  );
  // The mobile app trusts only the exact editor address it opened, so this
  // page answers on its prefixed path instead of redirecting to a bare one.
  const isPrefixedNativeEditor = supportedLocales.some(
    (locale) => req.nextUrl.pathname === `/${locale}/native-collaboration`
  );

  const nextIntlMiddleware = createIntlMiddleware({
    locales: supportedLocales,
    defaultLocale: isPrefixedPublicLogin ? defaultLocale : (locale as Locale),
    localeDetection: false,
    localePrefix: isPrefixedNativeEditor ? 'always' : 'as-needed',
  });

  return nextIntlMiddleware(req);
};
