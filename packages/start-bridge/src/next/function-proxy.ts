import {
  getAppSessionRefreshTokenFromRequest,
  getAppSessionTokenFromRequest,
  getWebAppSessionRefreshTokenFromRequest,
  getWebAppSessionTokenFromRequest,
  hasSupportedSupabaseAuthCookie,
} from '@tuturuuu/auth/app-session';
import {
  appSessionFailureResponse,
  preserveMfaRecoveryCookies,
  propagateAuthCookies,
  refreshAppSessionForRequest,
} from '@tuturuuu/auth/proxy';
import {
  mountedSessionFailureResponse,
  withoutExpiringCookies,
} from '@tuturuuu/auth/proxy/mounted-failure';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import type { NextRequest } from 'next/dist/server/web/spec-extension/request';
import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import { maybeBridgeRequest } from '../server/request-context';
import {
  MOUNTED_ASSURANCE_ERRORS,
  withoutMountedCredentials,
} from './mounted-credentials';

export interface FunctionProxyOptions {
  /** App-session audience, e.g. `meet`. */
  targetApp: Parameters<typeof refreshAppSessionForRequest>[1]['targetApp'];
  /** Rate-limit prefix; defaults to `proxy:<app>:functions`. */
  prefixBase?: string;
  /**
   * Who resolves the session of a mounted request: `shared` (default) checks
   * the apex provider session here; `caller` when the app's own wrapper has
   * already resolved it for this request.
   */
  mountedSession?: 'shared' | 'caller';
  /** Customises the continuation after a refreshed session (e.g. locale). */
  continueWith?: (
    request: NextRequest,
    sessionResponse: NextResponse
  ) => NextResponse;
}

/**
 * Middleware for the server-function base: GET or JSON POST only, resolves an
 * existing session, then applies the API proxy guard. Requests with no session
 * cookie are not resolved. A host-root request refreshes its app session
 * (supabase-first). A mounted request (a non-empty base resolved by the bridge
 * from the URL) resolves the shared apex provider session (supabase-only):
 * the same session and second-step checks as its pages. A verified session
 * continues with a refresh's cookie rewrites and never expires Web's cookies,
 * and a second-step or assurance failure is refused the same way. Any other
 * mounted request continues signed out, with provider cookies, app-session
 * cookies and Authorization removed, so nothing downstream can resolve a
 * session the shared check did not verify.
 */
export function createFunctionProxy(options: FunctionProxyOptions) {
  const prefixBase =
    options.prefixBase ?? `proxy:${options.targetApp}:functions`;
  return async function functionProxy(request: NextRequest) {
    if (request.method !== 'GET' && request.method !== 'POST')
      return new NextResponse(null, {
        status: 405,
        headers: { Allow: 'GET, POST' },
      });
    if (
      request.method === 'POST' &&
      request.headers
        .get('content-type')
        ?.split(';')[0]
        ?.trim()
        .toLowerCase() !== 'application/json'
    )
      return new NextResponse(null, { status: 415 });
    // The URL-derived base from the bridge request context; never a header.
    const mounted = Boolean(maybeBridgeRequest()?.appBase);
    if (mounted && options.mountedSession === 'caller')
      return continueAfterGuard(request, null, null);
    const hasSession =
      hasSupportedSupabaseAuthCookie(request) ||
      getAppSessionTokenFromRequest(request) ||
      getWebAppSessionTokenFromRequest(request) ||
      getAppSessionRefreshTokenFromRequest(request) ||
      getWebAppSessionRefreshTokenFromRequest(request);
    const session = hasSession
      ? await refreshAppSessionForRequest(request, {
          sessionMode: mounted ? 'supabase-only' : 'supabase-first',
          targetApp: options.targetApp,
        })
      : null;
    if (!mounted) {
      if (session && !session.ok)
        return appSessionFailureResponse(
          request,
          session.error,
          session.response
        );
      return continueAfterGuard(request, session, null);
    }
    // Web owns the provider cookies: a mounted response carries a refresh's
    // rewrites (and their stale-chunk deletions) but never expires a cookie.
    if (session?.ok)
      return continueAfterGuard(
        request,
        { response: withoutExpiringCookies(session.response) },
        null
      );
    if (session && MOUNTED_ASSURANCE_ERRORS.has(session.error))
      return mountedSessionFailureResponse(
        request,
        session.error,
        session.response
      );
    // No verified shared session on a mount: continue signed out, so nothing
    // behind the proxy can resolve a user from any remaining credential.
    return continueAfterGuard(
      request,
      null,
      withoutMountedCredentials(request)
    );
  };

  async function continueAfterGuard(
    request: NextRequest,
    session: { response: NextResponse } | null,
    anonymousHeaders: Headers | null
  ) {
    const mounted = Boolean(maybeBridgeRequest()?.appBase);
    const guard = await guardApiProxyRequest(request, { prefixBase });
    if (guard) {
      if (session) propagateAuthCookies(session.response, guard);
      const refused = preserveMfaRecoveryCookies(request, guard);
      return mounted ? withoutExpiringCookies(refused) : refused;
    }
    const response =
      session?.response ??
      (anonymousHeaders
        ? NextResponse.next({ request: { headers: anonymousHeaders } })
        : NextResponse.next());
    if (!options.continueWith) return response;
    if (!mounted) return options.continueWith(request, response);
    // The request overrides already carry the verified session. Its cookie
    // writes go to the browser only: replaying them onto the request would
    // apply a host-only clear after the shared-domain rewrite of that name.
    const cookies = response.headers.getSetCookie();
    response.headers.delete('set-cookie');
    const continuation = options.continueWith(request, response);
    continuation.headers.delete('set-cookie');
    for (const cookie of cookies)
      continuation.headers.append('set-cookie', cookie);
    return continuation;
  }
}
