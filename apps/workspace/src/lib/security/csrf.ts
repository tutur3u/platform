import {
  type CsrfExemption,
  type CsrfMode,
  checkCsrf,
  createCsrfReportLimiter,
  parseCsrfMode,
} from '@tuturuuu/auth/csrf';
import { type NextRequest, NextResponse } from 'next/server';

/**
 * Routes that authenticate unsafe requests by signature or URL secret.
 */
export const WORKSPACE_CSRF_EXEMPTIONS: readonly CsrfExemption[] = [
  {
    pathname: '/api/v1/webhooks/',
    reason: 'Provider webhooks are verified by their URL secret or signature',
  },
];

/**
 * Logout endpoints clear session cookies even if the request carried none,
 * so they always require same-origin proof.
 */
export const WORKSPACE_SESSION_CLEARING_PATHS: ReadonlySet<string> = new Set([
  '/api/auth/logout',
  '/api/v1/auth/accounts/logout',
  '/api/v1/auth/accounts/logout-all',
]);

/**
 * Trusted browser origins for Workspace API requests across both the apex
 * mount (`https://tuturuuu.com/workspace`) and the legacy subdomain while it
 * remains reachable.
 */
export const WORKSPACE_CSRF_TRUSTED_ORIGINS: readonly string[] = [
  'https://tuturuuu.com',
  'https://workspace.tuturuuu.com',
];

const shouldReportCsrfFailure = createCsrfReportLimiter();

/**
 * Edge-safe CSRF check for Workspace's `/api/*` proxy branch, mirroring Web's
 * `guardWebApiCsrf` without server-only imports. Every unowned `/api/*` call
 * still forwards exclusively to `resolveWebApiOrigin(env)` where Web enforces
 * both CSRF and the API cost guard.
 */
export function guardWorkspaceApiCsrf(
  req: NextRequest,
  {
    configuredOrigin,
    mode = parseCsrfMode(process.env.TTR_CSRF_MODE),
  }: { configuredOrigin: string; mode?: CsrfMode }
): NextResponse | null {
  if (mode === 'off') return null;

  const normalizedPath = req.nextUrl.pathname.replace(/\/+$/u, '') || '/';
  const verdict = checkCsrf({
    allowedOrigins: [
      req.nextUrl.origin,
      configuredOrigin,
      ...WORKSPACE_CSRF_TRUSTED_ORIGINS,
    ],
    bearerRequiresNoSessionCookie: true,
    exemptions: WORKSPACE_CSRF_EXEMPTIONS,
    trustedSameSiteOrigins: WORKSPACE_CSRF_TRUSTED_ORIGINS,
    headers: req.headers,
    method: req.method,
    pathname: req.nextUrl.pathname,
    requireOriginWithoutSessionCookie:
      WORKSPACE_SESSION_CLEARING_PATHS.has(normalizedPath),
  });

  if (verdict.ok) return null;

  const reportKey = `${req.nextUrl.pathname}|${verdict.reason}|${verdict.origin}`;
  if (shouldReportCsrfFailure(reportKey)) {
    console.warn('Workspace CSRF check failed', {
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
