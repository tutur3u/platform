import {
  type CsrfExemption,
  type CsrfMode,
  checkCsrf,
  createCsrfReportLimiter,
  parseCsrfMode,
} from '@tuturuuu/auth/csrf';
import { UPSKII_NATIVE_PATH } from '@tuturuuu/internal-api/upskii-native';
import { type NextRequest, NextResponse } from 'next/server';
import { isDesktopAccountAction } from '@/lib/auth/desktop-account-action';

/**
 * Routes that may receive an unsafe cookie-bearing request from another site
 * and authenticate it on their own. Every entry needs a reason and a test.
 */
export const WEB_CSRF_EXEMPTIONS: readonly CsrfExemption[] = [
  {
    pathname: '/api/v1/webhooks/',
    reason: 'Provider webhooks are verified by their URL secret or signature',
  },
];

/**
 * Endpoints whose response clears the session cookies. They need same-origin
 * proof even without a session cookie, because a browser applies the cookie
 * deletions to a cross-site top-level POST that carried none.
 */
export const WEB_SESSION_CLEARING_PATHS: ReadonlySet<string> = new Set([
  '/api/auth/logout',
  '/api/v1/auth/accounts/logout',
  '/api/v1/auth/accounts/logout-all',
]);

/**
 * The desktop app calls these itself, without a page and so without an origin.
 * Each route checks the same signal again and verifies the session.
 */
export const WEB_DESKTOP_ACTION_PATHS: ReadonlySet<string> = new Set([
  '/api/auth/logout',
  '/api/v1/auth/mfa/totp/complete',
]);

/**
 * Origins of satellite apps whose `/api/*` requests are forwarded verbatim to
 * Web. A forwarded request arrives on Web's own host, so a client that sends
 * no `Sec-Fetch-Site` or `same-site` proves trust with its exact `Origin`.
 * The `tuturuuu.com/<app>` mounts share Web's origin and need no entry.
 */
export const WEB_CSRF_TRUSTED_ORIGINS: readonly string[] = [
  'https://workspace.tuturuuu.com',
  // Drive's subdomain forwards its cookie-bearing /api requests to Web while it
  // still serves pages. It leaves this list once its navigations answer 301 to
  // tuturuuu.com/drive (docs-internal/build/drive/sharing.mdx).
  'https://drive.tuturuuu.com',
];

const MEET_ORIGIN = 'https://meet.tuturuuu.com';
const PLATFORM_ORIGIN = 'https://tuturuuu.com';

/** The browser-only Meet activity endpoint is forwarded from the Meet subdomain. */
export function checkUpskiiMeetCsrf(req: NextRequest) {
  const allowedOrigins = [
    PLATFORM_ORIGIN,
    MEET_ORIGIN,
    ...(process.env.NODE_ENV === 'development' ? [req.nextUrl.origin] : []),
  ];
  const verdict = checkCsrf({
    allowedOrigins,
    trustedSameSiteOrigins: [MEET_ORIGIN],
    method: req.method,
    pathname: req.nextUrl.pathname,
    requireOriginWithoutSessionCookie: true,
    // Browser origin proof is required here even when a bearer is present.
    headers: {
      get: (name) => (name === 'authorization' ? null : req.headers.get(name)),
    },
  });
  const origin = req.headers.get('origin');
  if (!verdict.ok || (origin !== null && allowedOrigins.includes(origin)))
    return verdict;
  return {
    ok: false,
    reason: origin === null ? 'missing-origin' : 'origin-mismatch',
    origin,
    secFetchSite: req.headers.get('sec-fetch-site'),
  } as const;
}

const shouldReportCsrfFailure = createCsrfReportLimiter();

/**
 * Web adapter for the framework-free CSRF check. The mode comes from
 * `TTR_CSRF_MODE` (`off` by default, then `report`, then `enforce`).
 */
export function guardWebApiCsrf(
  req: NextRequest,
  {
    configuredOrigin,
    mode = parseCsrfMode(process.env.TTR_CSRF_MODE),
  }: { configuredOrigin: string; mode?: CsrfMode }
): NextResponse | null {
  if (mode === 'off') return null;
  if (
    WEB_DESKTOP_ACTION_PATHS.has(req.nextUrl.pathname) &&
    isDesktopAccountAction(req)
  )
    return null;

  const verdict =
    req.nextUrl.pathname.replace(/\/+$/u, '') === UPSKII_NATIVE_PATH
      ? checkUpskiiMeetCsrf(req)
      : checkCsrf({
          allowedOrigins: [
            req.nextUrl.origin,
            configuredOrigin,
            ...WEB_CSRF_TRUSTED_ORIGINS,
          ],
          // A bearer string never stands in for origin proof on a cookie-bearing
          // mutation. The global check rolls out independently of route-level checks.
          bearerRequiresNoSessionCookie: true,
          exemptions: WEB_CSRF_EXEMPTIONS,
          trustedSameSiteOrigins: WEB_CSRF_TRUSTED_ORIGINS,
          headers: req.headers,
          method: req.method,
          pathname: req.nextUrl.pathname,
          requireOriginWithoutSessionCookie: WEB_SESSION_CLEARING_PATHS.has(
            // `/api/auth/logout/` is the same endpoint.
            req.nextUrl.pathname.replace(/\/+$/u, '') || '/'
          ),
        });
  if (verdict.ok) return null;

  const reportKey = `${req.nextUrl.pathname}|${verdict.reason}|${verdict.origin}`;
  if (shouldReportCsrfFailure(reportKey)) {
    console.warn('CSRF check failed', {
      method: req.method,
      mode,
      origin: verdict.origin,
      reason: verdict.reason,
      route: req.nextUrl.pathname,
      secFetchSite: verdict.secFetchSite,
    });
  }

  if (mode === 'report') return null;

  return NextResponse.json(
    { code: 'CSRF_REJECTED', error: 'Cross-origin request rejected' },
    { status: 403 }
  );
}
