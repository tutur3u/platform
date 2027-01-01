import {
  appSessionFailureResponse,
  consumeVerifyTokenRequest,
  createCentralizedAuthProxy,
  createMountedAppAuth,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from '@tuturuuu/auth/proxy';
import { clearSupabaseAuthCookies } from '@tuturuuu/auth/app-session';
import { withCanonicalLocaleCookie } from '@tuturuuu/auth/locale-cookie';
import {
  officePageRedirect,
  permanentLocaleRedirect,
} from '@tuturuuu/satellite/locale-redirect';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import {
  type NextRequest,
  NextResponse,
} from '@tuturuuu/start-bridge/next/server';
import createIntlMiddleware from 'next-intl/middleware';
import { BASE_URL, TTR_URL } from './constants/common';
import { routing, supportedLocales } from './i18n/routing';

const targetApp = 'docs-app';
const mountedAuth = createMountedAppAuth({ targetApp });
const appSession = { targetApp, sessionMode: 'supabase-first' } as const;
const authorize = createCentralizedAuthProxy({
  appSession,
  canonicalOrigins: [BASE_URL],
  webAppUrl: TTR_URL,
  publicPaths: [],
  excludeRootPath: true,
  skipApiRoutes: true,
  mfa: { enabled: false },
});
const localize = createIntlMiddleware(routing);

async function handleApi(request: NextRequest, path: string) {
  // Local session writers are available only on the app's subdomain.
  const mounted = mountedAuth.isMounted(request);
  if (
    path === '/api/auth/refresh-app-session' ||
    path === '/api/auth/verify-app-token'
  ) {
    return mounted
      ? new NextResponse(null, { status: 404 })
      : NextResponse.next();
  }
  if (path === '/api/build-info') return NextResponse.next();
  // Signing out on the mount must work whatever state the session is in. The
  // bridge forwards it to the website, which ends the shared session.
  if (mounted && path === '/api/auth/logout') {
    return (
      (await guardApiProxyRequest(request, {
        prefixBase: 'proxy:docs-app:api',
      })) ?? NextResponse.next()
    );
  }
  const session = mounted
    ? await mountedAuth.resolveSession(request)
    : await refreshAppSessionForRequest(request, appSession);
  if (!session.ok) {
    return appSessionFailureResponse(request, session.error, session.response);
  }

  const guard = await guardApiProxyRequest(request, {
    prefixBase: 'proxy:docs-app:api',
  });
  if (guard) {
    propagateAuthCookies(session.response, guard);
    return guard;
  }
  return (
    session.response ?? clearSupabaseAuthCookies(request, NextResponse.next())
  );
}

async function handleProxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path === '/api' || path.startsWith('/api/'))
    return handleApi(request, path);

  const mounted = mountedAuth.isMounted(request);
  if (!mounted) {
    const verified = await consumeVerifyTokenRequest(request, {
      locales: supportedLocales,
    });
    if (verified) return verified;
  }

  const localized = mounted ? localize(request) : undefined;
  if (localized) {
    const redirect = officePageRedirect(request, localized);
    if (redirect) return redirect;
  }

  const authorized = mounted
    ? await mountedAuth.auth(request)
    : await authorize(request);
  if (authorized.status >= 400 || authorized.headers.has('Location'))
    return authorized;

  const response = permanentLocaleRedirect(
    request,
    localized ?? localize(request)
  );
  propagateAuthCookies(authorized, response);
  return response;
}

export const proxy = withCanonicalLocaleCookie(handleProxy, {
  cookieName: 'NEXT_LOCALE',
  webAppUrl: TTR_URL,
  canonicalOrigins: [BASE_URL],
});

export const config = {
  matcher: [
    '/((?!(?:assets|_next/static|_next/image)(?:/|$)|(?:favicon\\.ico|robots\\.txt|sitemap\\.xml|site\\.webmanifest)$).*)',
    '/api/:path*',
  ],
};
