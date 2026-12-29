import {
  clearSupabaseAuthCookies,
  hasSupportedSupabaseAuthCookie,
  hasWebAppSessionTokenFromRequest,
} from '@tuturuuu/auth/app-session';
import {
  appSessionFailureResponse,
  createMountedAppAuth,
  normalizeAuthRedirectPath,
  propagateAuthCookies,
  refreshAppSessionForRequest,
  secondStepRedirect,
  withRequestBasePath,
} from '@tuturuuu/auth/proxy';
import {
  mountedSessionFailureResponse,
  nonExpiringCookieCarrier,
} from '@tuturuuu/auth/proxy/mounted-failure';
import {
  getAppMountBasePaths,
  SHARED_APP_ORIGIN,
} from '@tuturuuu/utils/app-mounts';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { BASE_URL, WEB_APP_URL } from './constants/common';

const AUTH_LOOP_PATHS = new Set([
  '/api/auth/callback',
  '/login',
  '/verify-token',
]);
const MAX_REDIRECT_DEPTH = 5;
const mountedAuth = createMountedAppAuth({ targetApp: 'lettin' });

export function isMountedLettinRequest(request: NextRequest): boolean {
  return (
    request.nextUrl.origin === SHARED_APP_ORIGIN &&
    getAppMountBasePaths('lettin').includes(request.nextUrl.basePath)
  );
}

function isAuthLoopPath(appRelativePath: string): boolean {
  const normalized =
    appRelativePath.replace(/^\/(?:en|vi)(?=\/|$)/u, '').replace(/\/+$/u, '') ||
    '/';
  return AUTH_LOOP_PATHS.has(normalized);
}

function stripBasePrefix(pathname: string, basePath: string): string {
  if (pathname === basePath) return '/';
  if (pathname.startsWith(`${basePath}/`)) {
    return pathname.slice(basePath.length);
  }
  return pathname;
}

/**
 * Fences a login `next` destination to an app-relative path inside `basePath`
 * on `SHARED_APP_ORIGIN`. Rejects external origins, other mounted apps on the
 * apex, scheme-relative URLs, backslashes, control characters, traversal
 * escapes (raw or percent-encoded), double slashes, credentials and auth loops.
 */
export function normalizeMountedNextPath(
  rawValue: string | null | undefined,
  basePath: string
): string {
  if (!rawValue) return '/';

  let candidate = rawValue;

  for (let depth = 0; depth < MAX_REDIRECT_DEPTH; depth += 1) {
    if (
      !candidate ||
      /[\\\u0000-\u0020]/u.test(candidate) ||
      candidate.startsWith('//')
    ) {
      return '/';
    }

    if (/^(?:%2f|https?%3a)/iu.test(candidate)) {
      try {
        candidate = decodeURIComponent(candidate);
      } catch {
        return '/';
      }
      if (
        !candidate ||
        /[\\\u0000-\u0020]/u.test(candidate) ||
        candidate.startsWith('//')
      ) {
        return '/';
      }
    }

    let targetUrl: URL;
    try {
      if (candidate.startsWith('/')) {
        const hasBase =
          candidate === basePath ||
          candidate.startsWith(`${basePath}/`) ||
          candidate.startsWith(`${basePath}?`) ||
          candidate.startsWith(`${basePath}#`);
        targetUrl = new URL(
          hasBase ? candidate : `${basePath}${candidate}`,
          SHARED_APP_ORIGIN
        );
      } else if (/^https:\/\//iu.test(candidate)) {
        targetUrl = new URL(candidate);
      } else {
        return '/';
      }
    } catch {
      return '/';
    }

    let pathname = targetUrl.pathname;
    let settled = false;
    for (let decodeStep = 0; decodeStep < MAX_REDIRECT_DEPTH; decodeStep += 1) {
      if (
        targetUrl.origin !== SHARED_APP_ORIGIN ||
        targetUrl.username ||
        targetUrl.password ||
        /[\\\u0000-\u0020]/u.test(pathname) ||
        pathname.includes('//') ||
        (pathname !== basePath && !pathname.startsWith(`${basePath}/`))
      ) {
        return '/';
      }

      let decoded: string;
      try {
        decoded = decodeURIComponent(pathname);
      } catch {
        return '/';
      }

      if (/[\\\u0000-\u0020]/u.test(decoded) || decoded.includes('//')) {
        return '/';
      }

      let normalized: URL;
      try {
        normalized = new URL(decoded, SHARED_APP_ORIGIN);
      } catch {
        return '/';
      }
      if (
        normalized.origin !== SHARED_APP_ORIGIN ||
        (normalized.pathname !== basePath &&
          !normalized.pathname.startsWith(`${basePath}/`))
      ) {
        return '/';
      }

      if (decoded === pathname) {
        settled = true;
        break;
      }
      pathname = normalized.pathname;
    }

    if (!settled) return '/';

    const appRelative = stripBasePrefix(pathname, basePath);
    if (
      !appRelative.startsWith('/') ||
      appRelative.startsWith('//') ||
      new URL(appRelative, SHARED_APP_ORIGIN).origin !== SHARED_APP_ORIGIN
    ) {
      return '/';
    }

    if (isAuthLoopPath(appRelative)) {
      const nested =
        targetUrl.searchParams.get('nextUrl') ??
        targetUrl.searchParams.get('next') ??
        targetUrl.searchParams.get('returnUrl');
      if (!nested) return '/';
      candidate = nested;
      continue;
    }

    return `${appRelative}${targetUrl.search}`;
  }

  return '/';
}

// Resolve login before rendering starts so HTTP clients receive a Location header.
export async function getLoginRedirect(request: NextRequest) {
  if (isMountedLettinRequest(request)) {
    const basePath = request.nextUrl.basePath;
    const nextPath = normalizeMountedNextPath(
      request.nextUrl.searchParams.get('next'),
      basePath
    );
    const session =
      request.nextUrl.searchParams.get('refresh') === '1'
        ? null
        : await mountedAuth.resolveSession(request);
    if (
      session &&
      !session.ok &&
      (session.error === 'MFA required' ||
        session.error === 'Account assurance unavailable')
    ) {
      return mountedSessionFailureResponse(
        request,
        session.error,
        session.response,
        nextPath
      );
    }

    const returnUrl = new URL(`${basePath}/verify-token`, SHARED_APP_ORIGIN);
    returnUrl.searchParams.set('nextUrl', nextPath);
    const loginUrl = new URL('/login', SHARED_APP_ORIGIN);
    loginUrl.searchParams.set('returnUrl', returnUrl.toString());

    const destination = session?.ok
      ? new URL(withRequestBasePath(request, nextPath), SHARED_APP_ORIGIN)
      : loginUrl;

    const response = NextResponse.redirect(destination, {
      headers: { 'cache-control': 'private, no-store' },
    });
    if (session?.response) {
      propagateAuthCookies(
        nonExpiringCookieCarrier(session.response),
        response
      );
    }
    return response;
  }

  const nextPath = normalizeAuthRedirectPath(
    request.nextUrl.searchParams.get('next'),
    BASE_URL,
    '/'
  );
  const session =
    request.nextUrl.searchParams.get('refresh') === '1'
      ? null
      : await refreshAppSessionForRequest(request, {
          requireWebAppSession: true,
          sessionMode: 'supabase-first',
          targetApp: 'lettin',
        });
  const returnUrl = new URL('/verify-token', BASE_URL);
  returnUrl.searchParams.set('nextUrl', nextPath);
  const loginUrl = new URL('/login', WEB_APP_URL);
  loginUrl.searchParams.set('returnUrl', returnUrl.toString());
  if (
    session &&
    !session.ok &&
    (session.error === 'App session refresh unavailable' ||
      session.error === 'MFA required' ||
      session.error === 'Account assurance unavailable')
  ) {
    if (session.error === 'MFA required') {
      const step = secondStepRedirect(request, loginUrl, session.response);
      if (step) return step;
    }
    return appSessionFailureResponse(request, session.error, session.response);
  }
  const verifiedRequest = {
    headers: session?.ok
      ? (session.requestHeaders ?? request.headers)
      : request.headers,
  };
  const hasSharedSession =
    hasWebAppSessionTokenFromRequest(verifiedRequest) ||
    hasSupportedSupabaseAuthCookie(verifiedRequest);
  const response = NextResponse.redirect(
    session?.ok && hasSharedSession ? new URL(nextPath, BASE_URL) : loginUrl
  );
  if (session?.ok) propagateAuthCookies(session.response, response);
  else
    for (const cookie of session?.response?.headers.getSetCookie() ?? [])
      response.headers.append('set-cookie', cookie);
  return clearSupabaseAuthCookies(request, response);
}
