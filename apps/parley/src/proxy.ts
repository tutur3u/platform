import { hasAppLogoutFence } from '@tuturuuu/auth/app-session-core';
import { withCanonicalLocaleCookie } from '@tuturuuu/auth/locale-cookie';
import {
  createCentralizedAuthProxy,
  getRequestHeadersWithResponseCookies,
  propagateAuthCookies,
} from '@tuturuuu/auth/proxy';
import { resolveSupabaseSessionRequest } from '@tuturuuu/auth/supabase-session-user';
import { BASE_URL, TTR_URL } from '@tuturuuu/meet-core/constants/common';
import { hasParleyAccess } from '@tuturuuu/meet-core/parley-access';
import { meetChatFileProxyLimit } from '@tuturuuu/meet-core/features/call/lib/chat-attachment-policy';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import { NextRequest, NextResponse } from 'next/server';
import createIntlMiddleware from 'next-intl/middleware';
import { meetAppUrl } from './features/studio/meet-links';
import { routing } from './i18n/routing';
import {
  parleyMeetRedirectEnabled,
  parleyMeetRedirectUrl,
} from './meet-redirect';

const auth = createCentralizedAuthProxy({
  canonicalOrigins: [BASE_URL],
  webAppUrl: TTR_URL,
  publicPaths: [
    '/login',
    '/verify-token',
    '/access-denied',
    '/en/login',
    '/vi/login',
    '/en/verify-token',
    '/vi/verify-token',
    '/en/access-denied',
    '/vi/access-denied',
  ],
  skipApiRoutes: false,
  excludeRootPath: false,
  mfa: { enabled: true, excludedPaths: ['/login'] },
});
const intl = createIntlMiddleware(routing);
async function handleProxy(request: NextRequest) {
  // Retiring Parley: pages move to Meet before any Parley authentication.
  if (parleyMeetRedirectEnabled()) {
    const target = parleyMeetRedirectUrl(request.nextUrl, meetAppUrl);
    if (target) return NextResponse.redirect(target, 308);
  }
  if (request.nextUrl.pathname.startsWith('/api/')) {
    const denied = await guardApiProxyRequest(request, {
      prefixBase: 'proxy:parley:api',
      maxPayloadBytes: meetChatFileProxyLimit(
        request.method,
        request.nextUrl.pathname
      ),
    });
    if (denied) return denied;
  }
  const path =
    request.nextUrl.pathname.replace(/^\/(en|vi)(?=\/|$)/u, '') || '/';
  if (
    [
      '/api/auth/verify-app-token',
      '/api/auth/refresh-app-session',
      '/api/auth/logout',
      '/api/build-info',
    ].includes(path)
  )
    return NextResponse.next();
  if (hasAppLogoutFence(request) && path !== '/verify-token')
    return auth(request);
  if (['/login', '/verify-token', '/access-denied'].includes(path))
    return intl(request);
  const response = await auth(request);
  const finish = (result: NextResponse) => {
    propagateAuthCookies(response, result);
    return result;
  };
  if (response.status >= 400) return response;
  if (response.headers.get('location')) {
    if (!path.startsWith('/api/')) return response;
    const denied = NextResponse.json(
      { error: 'Authentication required' },
      { status: 401 }
    );
    return finish(denied);
  }
  const requestHeaders = getRequestHeadersWithResponseCookies(
    request,
    response
  );
  // The provider proxy already forwards refreshed, verified cookies. Replaying
  // host-only cleanup from Set-Cookie would erase same-name shared cookies.
  const providerCookie = response.headers.get('x-middleware-request-cookie');
  if (providerCookie !== null) requestHeaders.set('cookie', providerCookie);
  const { user } = await resolveSupabaseSessionRequest({
    headers: requestHeaders,
    url: request.url,
  });
  if (!user)
    return finish(
      path.startsWith('/api/')
        ? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        : NextResponse.redirect(
            new URL(
              `/login?next=${encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search)}`,
              request.url
            )
          )
    );
  try {
    if (!(await hasParleyAccess(user.id)))
      return finish(
        path.startsWith('/api/')
          ? NextResponse.json({ error: 'Forbidden' }, { status: 403 })
          : NextResponse.redirect(new URL('/access-denied', request.url))
      );
  } catch {
    return finish(
      NextResponse.json(
        { error: 'Access verification unavailable' },
        { status: 503 }
      )
    );
  }
  const result = path.startsWith('/api/')
    ? NextResponse.next({ request: { headers: requestHeaders } })
    : intl(new NextRequest(request, { headers: requestHeaders }));

  return finish(result);
}

const LOCALE_COOKIE_ORIGINS = {
  canonicalOrigins: [BASE_URL],
  webAppUrl: TTR_URL,
};

const proxy = withCanonicalLocaleCookie(handleProxy, LOCALE_COOKIE_ORIGINS);
export default proxy;

export const config = {
  matcher: [
    // Asset extensions skip the proxy only at the root and inside public
    // asset folders, so protected routes can never bypass it via a suffix.
    '/((?!(?:_next/static|_next/image)(?:/|$)|(?:favicon\\.ico|meet-live-processor\\.js)$|(?:media)/.+\\.(?:svg|png|jpg|jpeg|gif|webp)$|[^/]+\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
