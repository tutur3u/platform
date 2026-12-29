import { hasAppLogoutFence } from '@tuturuuu/auth/app-session-core';
import { withCanonicalLocaleCookie } from '@tuturuuu/auth/locale-cookie';
import {
  appSessionFailureResponse,
  createCentralizedAuthProxy,
  createMountedAppAuth,
  getRequestHeadersWithResponseCookies,
  propagateAuthCookies,
} from '@tuturuuu/auth/proxy';
import { resolveSupabaseSessionRequest } from '@tuturuuu/auth/supabase-session-user';
import { BASE_URL, TTR_URL } from '@tuturuuu/meet-core/constants/common';
import { meetChatFileProxyLimit } from '@tuturuuu/meet-core/features/call/lib/chat-attachment-policy';
import { hasParleyAccess } from '@tuturuuu/meet-core/parley-access';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import { guardBrowserApiSession } from '@tuturuuu/utils/required-mfa-api-session';
import { NextRequest, NextResponse } from 'next/server';
import createIntlMiddleware from 'next-intl/middleware';
import { meetAppUrl } from './features/studio/meet-links';
import { routing } from './i18n/routing';
import {
  parleyMeetRedirectEnabled,
  parleyMeetRedirectUrl,
} from './meet-redirect';

const mountedAuth = createMountedAppAuth({
  targetApp: 'parley',
  publicPaths: ['/access-denied'],
});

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

async function verifyParleyEligibility(
  request: NextRequest,
  requestHeaders: Headers,
  path: string,
  finish: (result: NextResponse) => NextResponse
): Promise<NextResponse | null> {
  const { user } = await resolveSupabaseSessionRequest({
    headers: requestHeaders,
    url: request.url,
  });
  const basePath = request.nextUrl.basePath;
  if (!user)
    return finish(
      path.startsWith('/api/')
        ? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        : NextResponse.redirect(
            new URL(
              `${basePath}/login?next=${encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search)}`,
              request.url
            )
          )
    );
  try {
    if (!(await hasParleyAccess(user.id)))
      return finish(
        path.startsWith('/api/')
          ? NextResponse.json({ error: 'Forbidden' }, { status: 403 })
          : NextResponse.redirect(
              new URL(`${basePath}/access-denied`, request.url)
            )
      );
  } catch {
    return finish(
      NextResponse.json(
        { error: 'Access verification unavailable' },
        { status: 503 }
      )
    );
  }
  return null;
}

function withRequestHeaders(request: NextRequest, headers: Headers) {
  return new NextRequest(request, {
    headers,
    nextConfig: request.nextUrl.basePath
      ? { basePath: request.nextUrl.basePath }
      : undefined,
  });
}

async function handleMountedProxy(request: NextRequest, path: string) {
  const identity = (result: NextResponse) => result;
  if (path.startsWith('/api/')) {
    const session = await mountedAuth.resolveSession(request);
    if (!session.ok) {
      return appSessionFailureResponse(
        request,
        session.error,
        session.response
      );
    }
    const requestHeaders = session.response
      ? getRequestHeadersWithResponseCookies(request, session.response)
      : new Headers(request.headers);
    const denied = await verifyParleyEligibility(
      request,
      requestHeaders,
      path,
      identity
    );
    if (denied) return denied;
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const response = await mountedAuth.auth(request);
  if (response.status >= 400 || response.headers.get('location')) {
    return response;
  }
  const requestHeaders = getRequestHeadersWithResponseCookies(
    request,
    response
  );
  if (path === '/access-denied') {
    return intl(withRequestHeaders(request, requestHeaders));
  }
  const denied = await verifyParleyEligibility(
    request,
    requestHeaders,
    path,
    identity
  );
  if (denied) return denied;
  return intl(withRequestHeaders(request, requestHeaders));
}

async function handleProxy(request: NextRequest) {
  // Retiring Parley: pages move to Meet before any Parley authentication.
  if (parleyMeetRedirectEnabled()) {
    const target = parleyMeetRedirectUrl(request.nextUrl, meetAppUrl);
    if (target) return NextResponse.redirect(target, 308);
  }
  if (!request.nextUrl.pathname.startsWith('/api/'))
    return handleGuardedRequest(request);
  const guarded = async () =>
    (await guardApiProxyRequest(request, {
      prefixBase: 'proxy:parley:api',
      maxPayloadBytes: meetChatFileProxyLimit(
        request.method,
        request.nextUrl.pathname
      ),
    })) ?? handleGuardedRequest(request);
  // On its own host Parley renews the session before the check. A mounted app
  // never renews it.
  return mountedAuth.isMounted(request)
    ? guarded()
    : guardBrowserApiSession(request, guarded);
}

async function handleGuardedRequest(request: NextRequest) {
  const path =
    request.nextUrl.pathname.replace(/^\/(en|vi)(?=\/|$)/u, '') || '/';
  const mounted = mountedAuth.isMounted(request);
  if (path === '/api/build-info' || path === '/api/auth/logout') {
    return NextResponse.next();
  }
  if (
    path === '/api/auth/verify-app-token' ||
    path === '/api/auth/refresh-app-session'
  ) {
    // Local session writers are available only on the app's subdomain.
    return mounted
      ? new NextResponse(null, { status: 404 })
      : NextResponse.next();
  }
  if (mounted) {
    return handleMountedProxy(request, path);
  }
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
  const denied = await verifyParleyEligibility(
    request,
    requestHeaders,
    path,
    finish
  );
  if (denied) return denied;
  const result = path.startsWith('/api/')
    ? NextResponse.next({ request: { headers: requestHeaders } })
    : intl(withRequestHeaders(request, requestHeaders));

  return finish(result);
}

const LOCALE_COOKIE_ORIGINS = {
  canonicalOrigins: [BASE_URL],
  webAppUrl: TTR_URL,
};

export const proxy = withCanonicalLocaleCookie(
  handleProxy,
  LOCALE_COOKIE_ORIGINS
);
export default proxy;

export const config = {
  matcher: [
    // Asset extensions skip the proxy only at the root and inside public
    // asset folders, so protected routes can never bypass it via a suffix.
    '/((?!(?:assets|_next/static|_next/image)(?:/|$)|(?:favicon\\.ico|robots\\.txt|site\\.webmanifest|meet-live-processor\\.js|meet-audio-processor\\.js|meet-self-audio-processor\\.js)$|(?:media)/.+\\.(?:svg|png|jpg|jpeg|gif|webp)$|[^/]+\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
