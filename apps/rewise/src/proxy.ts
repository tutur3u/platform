import { clearSupabaseAuthCookies } from '@tuturuuu/auth/app-session';
import { withCanonicalLocaleCookie } from '@tuturuuu/auth/locale-cookie';
import {
  appSessionFailureResponse,
  preserveMfaRecoveryCookies,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from '@tuturuuu/auth/proxy';
import { negotiateAcceptLanguage } from '@tuturuuu/satellite/accept-language';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import type { NextRequest } from '@tuturuuu/start-bridge/next/server';
import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import { BASE_URL, TTR_URL } from './constants/common';
import { defaultLocale, type Locale, supportedLocales } from './i18n/routing';

const LOCAL_AUTH_API_PREFIX = '/api/auth/';

const getSupportedLocale = (locale: string): Locale | null => {
  return supportedLocales.includes(locale as Locale)
    ? (locale as Locale)
    : null;
};

async function handleProxy(req: NextRequest): Promise<NextResponse> {
  if (req.nextUrl.pathname.startsWith('/api')) {
    // Release identity is public (commit and build metadata only): no session
    // refresh, and no ambient identity reaches the handler.
    const isBuildInfoRead =
      req.nextUrl.pathname === '/api/build-info' &&
      (req.method === 'GET' || req.method === 'HEAD');
    if (isBuildInfoRead) {
      for (const cookie of req.cookies.getAll())
        req.cookies.delete(cookie.name);
      req.headers.delete('cookie');
      req.headers.delete('authorization');
      // Anonymous callers are still rate limited like every other API path.
      const guardResponse = await guardApiProxyRequest(req, {
        prefixBase: 'proxy:rewise:api',
      });
      if (guardResponse) return guardResponse;
      return NextResponse.next({ request: { headers: req.headers } });
    }
    const isLocalAuthApi = req.nextUrl.pathname.startsWith(
      LOCAL_AUTH_API_PREFIX
    );
    const appSessionRefresh = isLocalAuthApi
      ? null
      : await refreshAppSessionForRequest(req, {
          sessionMode: 'supabase-first',
          targetApp: 'rewise',
        });

    if (appSessionRefresh && !appSessionRefresh.ok) {
      return appSessionFailureResponse(
        req,
        appSessionRefresh.error,
        appSessionRefresh.response
      );
    }

    const guardResponse = await guardApiProxyRequest(req, {
      prefixBase: 'proxy:rewise:api',
    });
    if (guardResponse) {
      if (appSessionRefresh) {
        propagateAuthCookies(appSessionRefresh.response, guardResponse);
      }
      return preserveMfaRecoveryCookies(req, guardResponse);
    }

    return (
      appSessionRefresh?.response ??
      clearSupabaseAuthCookies(req, NextResponse.next())
    );
  }

  // Rewise is now Mira on Web. Every page navigation lands on Mira's home;
  // API routes above keep serving existing clients.
  return miraRedirect(req);
}

/**
 * Query parameters that can carry a credential or a one-time auth handoff.
 * They never follow a page to Mira: the redirect target is another app, and a
 * forwarded token would land in its address bar, history and logs.
 */
const MIRA_REDIRECT_DROPPED_PARAMS = new Set([
  'callbackurl',
  'code',
  'continue',
  'next',
  'nexturl',
  'otp',
  'redirect',
  'redirect_to',
  'redirect_uri',
  'redirecturl',
  'return',
  'return_to',
  'returnto',
  'returnurl',
  'state',
  'to',
]);

/**
 * Also dropped: any key naming a token, secret, password, credential, API
 * key, signature or session, or a return, redirect or callback address in any
 * spelling (`return_url`, `redirectTo`, `callback_url`, `next_url`).
 */
const MIRA_REDIRECT_DROPPED_PATTERN =
  /token|secret|passw|credential|api_?key|signature|session|return|redirect|callback|next_?url/u;

function isDroppedMiraParam(key: string): boolean {
  const name = key.toLowerCase();
  return (
    MIRA_REDIRECT_DROPPED_PARAMS.has(name) ||
    MIRA_REDIRECT_DROPPED_PATTERN.test(name)
  );
}

/** Auth handoff pages whose whole query is a credential exchange. */
const MIRA_REDIRECT_QUERYLESS_SEGMENTS = new Set(['verify-token', 'auth']);

/**
 * The query that follows a page to Mira: everything except credential and
 * return-address parameters, and nothing at all from auth handoff pages.
 */
function miraRedirectSearch(req: NextRequest, segment: string): string {
  if (MIRA_REDIRECT_QUERYLESS_SEGMENTS.has(segment)) return '';
  const kept = new URLSearchParams();
  for (const [key, value] of req.nextUrl.searchParams) {
    if (!isDroppedMiraParam(key)) kept.append(key, value);
  }
  const search = kept.toString();
  return search ? `?${search}` : '';
}

/**
 * Permanent redirect from any Rewise page to Mira on Web (`<web>/mira`).
 * Rewise paths have no Mira equivalent, so the path is dropped; the locale
 * prefix and the non-credential query are kept.
 */
function miraRedirect(req: NextRequest): NextResponse {
  const target = new URL('/mira', TTR_URL);
  const segments = req.nextUrl.pathname.split('/').filter(Boolean);
  const pathLocale = getSupportedLocale(
    req.nextUrl.pathname.split('/')[1] ?? ''
  );
  const locale =
    pathLocale ??
    negotiateAcceptLanguage(
      req.headers.get('accept-language'),
      supportedLocales,
      defaultLocale
    );
  if (pathLocale || locale !== defaultLocale)
    target.pathname = `/${locale}/mira`;
  target.search = miraRedirectSearch(
    req,
    (pathLocale ? segments[1] : segments[0]) ?? ''
  );
  const response = NextResponse.redirect(target, 308);
  if (!pathLocale) response.headers.append('Vary', 'Accept-Language');
  return response;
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
