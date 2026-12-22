import { type CsrfExemption, checkCsrf } from '@tuturuuu/auth/csrf';
import { type NextRequest, NextResponse } from 'next/server';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const EXEMPTIONS: readonly CsrfExemption[] = [
  {
    pathname: '/api/auth/logout',
    reason: 'Checks its own origins, including the central sign-out page',
  },
];

/**
 * Requires a browser write to a Mail API route to come from Mail's own pages.
 * Returns the refusal, or `null` to continue.
 *
 * Browsers send `Origin` with every write. Our servers forward a user's
 * session without `Origin` or `Sec-Fetch-Site` (Mira's reply drafts), so a
 * request with neither header continues to the route's own checks. The phone
 * app and the CLI send a bearer token and no session cookie.
 */
export function refuseCrossOriginMailWrite(request: NextRequest) {
  // The route matcher ignores repeated slashes, so this does too.
  const pathname = request.nextUrl.pathname.replace(/\/{2,}/gu, '/');
  if (pathname !== '/api' && !pathname.startsWith('/api/')) return null;
  if (SAFE_METHODS.has(request.method.toUpperCase())) return null;
  if (
    !request.headers.has('origin') &&
    !request.headers.has('sec-fetch-site')
  ) {
    return null;
  }

  const verdict = checkCsrf({
    allowedOrigins: [request.nextUrl.origin],
    // A route may fall back to the cookie when a bearer does not authenticate.
    bearerRequiresNoSessionCookie: true,
    exemptions: EXEMPTIONS,
    headers: request.headers,
    method: request.method,
    pathname,
  });
  if (verdict.ok) return null;

  return NextResponse.json(
    { code: 'CSRF_REJECTED', error: 'Cross-origin request rejected' },
    { headers: { 'Cache-Control': 'no-store' }, status: 403 }
  );
}
