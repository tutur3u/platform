import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import { isPublicBuildInfoRequest } from '@tuturuuu/utils/build-info-route';
import { withSecureLocaleCookie } from '@tuturuuu/utils/locale-cookie';
import { guardBrowserApiSession } from '@tuturuuu/utils/required-mfa-api-session';
import type { NextRequest } from '@tuturuuu/start-bridge/next/server';
import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import createIntlMiddleware from 'next-intl/middleware';
import { BASE_URL } from './constants/common';
import { routing } from './i18n/routing';

const intlMiddleware = createIntlMiddleware(routing);

/**
 * Anonymous marketing pages only: locale negotiation, no session reads, no
 * auth cookies on a page. Everything under `/api` belongs to the web app; any `/api`
 * request that still reaches this app goes through the shared API guard
 * (session renewal, payload limits, abuse and rate policies) like every other
 * app.
 */
async function handleProxy(request: NextRequest): Promise<NextResponse> {
  if (isPublicBuildInfoRequest(request)) {
    return NextResponse.next();
  }
  // The roadmap routes (MARKETING_ROADMAP_ROUTES=1 at build time, see
  // scripts/roadmap-routes.mjs) keep their own /roadmap and /roadmap/vi URLs:
  // no locale negotiation, rewrite or cookie. Off, this folds away.
  if (
    process.env.MARKETING_ROADMAP_ROUTES === '1' &&
    /^\/roadmap(?:\/|$)/u.test(request.nextUrl.pathname)
  ) {
    return NextResponse.next();
  }
  if (request.nextUrl.pathname.startsWith('/api')) {
    return guardBrowserApiSession(request, () =>
      guardApiProxyRequest(request, { prefixBase: 'proxy:marketing:api' })
    );
  }
  return intlMiddleware(request) as NextResponse;
}

export const proxy = withSecureLocaleCookie(handleProxy, () => BASE_URL);

export const config = {
  matcher: ['/((?!_next(?:/|$)|[^/]+\\.[^/]+$|(?:media)/.+\\.[^/]+$).*)'],
};
