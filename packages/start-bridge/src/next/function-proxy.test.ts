import { NextRequest } from 'next/dist/server/web/spec-extension/request';
import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withBridgeRequest } from '../server/request-context';

const auth = vi.hoisted(() => ({ refresh: vi.fn(), guard: vi.fn() }));
vi.mock('@tuturuuu/auth/app-session', () => ({
  hasSupportedSupabaseAuthCookie: (request: Request) =>
    /(?:^|;\s*)sb-[a-z]+-auth-token=/u.test(
      request.headers.get('cookie') ?? ''
    ),
  isSupabaseAuthCookieName: (name: string) =>
    /^sb-[A-Za-z0-9-]+-auth-token(?:\.\d+)?$/u.test(name),
  getAppSessionTokenFromRequest: () => null,
  getWebAppSessionTokenFromRequest: () => null,
  getAppSessionRefreshTokenFromRequest: () => null,
  getWebAppSessionRefreshTokenFromRequest: () => null,
}));
vi.mock('@tuturuuu/auth/proxy', () => ({
  refreshAppSessionForRequest: auth.refresh,
  appSessionFailureResponse: vi.fn(),
  propagateAuthCookies: vi.fn(),
  preserveMfaRecoveryCookies: (_request: Request, response: Response) =>
    response,
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: auth.guard,
}));

import { createFunctionProxy } from './function-proxy';

const proxy = createFunctionProxy({ targetApp: 'meet' });
type Init = NonNullable<ConstructorParameters<typeof NextRequest>[1]>;
const call = (url: string, appBase: string, init: Init = {}) => {
  const request = new NextRequest(url, {
    headers: {
      cookie: 'sb-ref-auth-token=x',
      'content-type': 'application/json',
    },
    ...init,
  });
  return withBridgeRequest({ request, appBase }, () => proxy(request));
};

describe('function proxy session handling', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    auth.guard.mockResolvedValue(null);
    const refreshed = NextResponse.next();
    refreshed.cookies.set('tuturuuu_app_session', 'fresh', { path: '/' });
    auth.refresh.mockResolvedValue({ ok: true, response: refreshed });
  });

  it('refreshes the satellite session at a host root', async () => {
    const response = await call('https://meet.tuturuuu.com/_serverFn/x', '', {
      method: 'POST',
      body: '{}',
    });
    expect(auth.refresh).toHaveBeenCalledOnce();
    expect(response.headers.getSetCookie()).toEqual([
      'tuturuuu_app_session=fresh; Path=/',
    ]);
  });

  it('resolves the shared provider session for a mounted request', async () => {
    // A refresh rewrites the provider cookie on the request and the response.
    const shared = NextResponse.next({
      request: {
        headers: new Headers({ cookie: 'sb-ref-auth-token=rotated' }),
      },
    });
    shared.cookies.set('sb-ref-auth-token', 'rotated', { path: '/' });
    shared.headers.append('set-cookie', 'sb-ref-auth-token.0=; Max-Age=0');
    shared.headers.append('set-cookie', 'NEXT_LOCALE=; Max-Age=0');
    auth.refresh.mockResolvedValue({ ok: true, response: shared });
    const response = await call(
      'https://tuturuuu.com/meet/_serverFn/x',
      '/meet',
      {
        method: 'POST',
        body: '{}',
      }
    );
    expect(auth.refresh).toHaveBeenCalledWith(expect.anything(), {
      sessionMode: 'supabase-only',
      targetApp: 'meet',
    });
    expect(auth.guard).toHaveBeenCalledOnce();
    // The rewrite and its stale chunk reach the browser; nothing else expires.
    expect(response.headers.getSetCookie()).toEqual([
      'sb-ref-auth-token=rotated; Path=/',
      'sb-ref-auth-token.0=; Max-Age=0',
    ]);
    expect(response.headers.get('x-middleware-request-cookie')).toBe(
      'sb-ref-auth-token=rotated'
    );
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('keeps the shared session through a continuation that applies cookies', async () => {
    // A shared-domain refresh rewrites the cookie, then clears the host-only
    // copy of the same name.
    const shared = NextResponse.next({
      request: { headers: new Headers({ cookie: 'sb-ref-auth-token=x' }) },
    });
    shared.headers.append(
      'set-cookie',
      'sb-ref-auth-token=x; Path=/; Domain=.tuturuuu.com'
    );
    shared.headers.append(
      'set-cookie',
      'sb-ref-auth-token=; Path=/; Max-Age=0'
    );
    auth.refresh.mockResolvedValue({ ok: true, response: shared });
    const continuing = createFunctionProxy({
      targetApp: 'calendar',
      continueWith(request, sessionResponse) {
        // Applies Set-Cookie to the forwarded request, as Calendar does.
        const cookies = new Map(
          (
            sessionResponse.headers.get('x-middleware-request-cookie') ??
            request.headers.get('cookie') ??
            ''
          )
            .split(';')
            .map((part) => part.trim().split('=') as [string, string])
            .filter(([name]) => name)
        );
        for (const cookie of sessionResponse.headers.getSetCookie()) {
          const [name, value] = cookie.split(';')[0]!.split('=');
          if (/max-age=0/iu.test(cookie)) cookies.delete(name!);
          else cookies.set(name!, value ?? '');
        }
        const headers = new Headers(request.headers);
        headers.set(
          'cookie',
          [...cookies].map(([name, value]) => `${name}=${value}`).join('; ')
        );
        return NextResponse.next({ request: { headers } });
      },
    });
    const request = new NextRequest('https://tuturuuu.com/calendar/_fn/x', {
      method: 'POST',
      body: '{}',
      headers: {
        cookie: 'sb-ref-auth-token=x',
        'content-type': 'application/json',
      },
    });
    const response = await withBridgeRequest(
      { request, appBase: '/calendar' },
      () => continuing(request)
    );
    expect(response.headers.get('x-middleware-request-cookie')).toBe(
      'sb-ref-auth-token=x'
    );
    // The browser still receives the rewrite and the host-only clear.
    expect(response.headers.getSetCookie()).toEqual([
      'sb-ref-auth-token=x; Path=/; Domain=.tuturuuu.com',
      'sb-ref-auth-token=; Path=/; Max-Age=0',
    ]);
  });

  it('continues a mounted call signed out when no shared session resolves', async () => {
    auth.refresh.mockResolvedValue({
      ok: false,
      error: 'Shared session unavailable',
      response: NextResponse.next(),
    });
    const response = await call(
      'https://tuturuuu.com/meet/_serverFn/x',
      '/meet',
      {
        method: 'POST',
        body: '{}',
        headers: {
          cookie: 'sb-ref-auth-token=x; NEXT_LOCALE=vi',
          authorization: 'Bearer y',
          'content-type': 'application/json',
        },
      }
    );
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-request-cookie')).toBe(
      'NEXT_LOCALE=vi'
    );
    expect(response.headers.get('x-middleware-request-authorization')).toBe(
      null
    );
    expect(
      response.headers.get('x-middleware-override-headers')?.split(',')
    ).not.toContain('authorization');
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it('keeps Web cookies on a mounted assurance refusal', async () => {
    const refused = NextResponse.json(
      { error: 'MFA required' },
      { status: 403 }
    );
    refused.headers.append('set-cookie', 'sb-ref-auth-token=; Max-Age=0');
    refused.headers.append('set-cookie', 'NEXT_LOCALE=; Max-Age=0');
    auth.refresh.mockResolvedValue({
      ok: false,
      error: 'MFA required',
      response: refused,
    });
    const response = await call(
      'https://tuturuuu.com/meet/_serverFn/x',
      '/meet'
    );
    expect(response.status).toBe(403);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it('keeps Web cookies on a mounted guard refusal', async () => {
    auth.refresh.mockResolvedValue({ ok: true, response: NextResponse.next() });
    const refused = new NextResponse(null, { status: 429 });
    refused.headers.append('set-cookie', 'sb-ref-auth-token=; Max-Age=0');
    auth.guard.mockResolvedValue(refused);
    const response = await call(
      'https://tuturuuu.com/meet/_serverFn/x',
      '/meet'
    );
    expect(response.status).toBe(429);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it('leaves a mounted session to a caller that resolved it', async () => {
    const callerProxy = createFunctionProxy({
      targetApp: 'meet',
      mountedSession: 'caller',
    });
    const request = new NextRequest('https://tuturuuu.com/meet/_serverFn/x', {
      method: 'POST',
      body: '{}',
      headers: {
        cookie: 'sb-ref-auth-token=x',
        'content-type': 'application/json',
      },
    });
    const response = await withBridgeRequest(
      { request, appBase: '/meet' },
      () => callerProxy(request)
    );
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(response.headers.get('x-middleware-next')).toBe('1');
    const root = new NextRequest('https://meet.tuturuuu.com/_serverFn/x', {
      headers: { cookie: 'sb-ref-auth-token=x' },
    });
    await withBridgeRequest({ request: root, appBase: '' }, () =>
      callerProxy(root)
    );
    expect(auth.refresh).toHaveBeenCalledOnce();
  });

  it('keeps method, content-type and guard checks for mounted requests', async () => {
    expect(
      (
        await call('https://tuturuuu.com/meet/_serverFn/x', '/meet', {
          method: 'PUT',
        })
      ).status
    ).toBe(405);
    expect(
      (
        await call('https://tuturuuu.com/meet/_serverFn/x', '/meet', {
          method: 'POST',
          body: 'a=1',
          headers: {
            'content-type': 'text/plain',
            cookie: 'sb-ref-auth-token=x',
          },
        })
      ).status
    ).toBe(415);
    auth.guard.mockResolvedValue(new NextResponse(null, { status: 429 }));
    expect(
      (await call('https://tuturuuu.com/meet/_serverFn/x', '/meet')).status
    ).toBe(429);
  });
});
