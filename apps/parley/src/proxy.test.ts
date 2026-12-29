import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  auth: vi.fn(),
  mountedIsMounted: vi.fn(),
  mountedAuth: vi.fn(),
  mountedResolveSession: vi.fn(),
  appSessionFailureResponse: vi.fn(),
  session: vi.fn(),
  access: vi.fn(),
  propagate: vi.fn(),
  guard: vi.fn(),
  intl: vi.fn(),
  headers: vi.fn(),
  renew: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({ updateSession: f.renew }));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: f.guard,
}));
vi.mock('@tuturuuu/auth/supabase-session-user', () => ({
  resolveSupabaseSessionRequest: f.session,
}));
vi.mock('@tuturuuu/auth/proxy', () => ({
  appSessionFailureResponse: f.appSessionFailureResponse,
  createCentralizedAuthProxy: () => f.auth,
  createMountedAppAuth: () => ({
    isMounted: f.mountedIsMounted,
    auth: f.mountedAuth,
    resolveSession: f.mountedResolveSession,
  }),
  getRequestHeadersWithResponseCookies: f.headers,
  propagateAuthCookies: f.propagate,
}));
vi.mock('@tuturuuu/meet-core/constants/common', () => ({
  BASE_URL: 'http://localhost:7834',
  TTR_URL: 'http://localhost:7803',
}));
vi.mock('@tuturuuu/meet-core/parley-access', () => ({
  hasParleyAccess: f.access,
}));
vi.mock('./features/studio/meet-links', () => ({
  meetAppUrl: (path: string) => `https://meet.test${path}`,
}));
vi.mock('./i18n/routing', () => ({
  routing: { locales: ['en', 'vi'], defaultLocale: 'en' },
}));
vi.mock('next-intl/middleware', () => ({
  default: () => f.intl,
}));

import proxy from './proxy';

afterEach(() => vi.unstubAllEnvs());

const request = (path: string) =>
  new NextRequest(`http://localhost:7834${path}`);
beforeEach(() => {
  vi.resetAllMocks();
  f.mountedIsMounted.mockReturnValue(false);
  f.mountedAuth.mockResolvedValue(NextResponse.next());
  f.mountedResolveSession.mockResolvedValue({
    ok: true,
    response: NextResponse.next(),
  });
  f.appSessionFailureResponse.mockImplementation(
    (_req: NextRequest, error: string) =>
      NextResponse.json(
        { error },
        { status: error === 'Account assurance unavailable' ? 503 : 401 }
      )
  );
  f.auth.mockResolvedValue(NextResponse.next());
  f.headers.mockImplementation((request: Request) => request.headers);
  f.intl.mockReturnValue(NextResponse.next());
  f.session.mockResolvedValue({ user: { id: 'verified-user' } });
  f.access.mockResolvedValue(true);
  f.guard.mockResolvedValue(null);
});
it('requires eligibility with a verified shared Supabase session', async () => {
  f.access.mockResolvedValue(false);
  const response = await proxy(request('/r/code'));
  expect(response.headers.get('location')).toBe(
    'http://localhost:7834/access-denied'
  );
  expect(f.access).toHaveBeenCalledWith('verified-user');
});
it('rejects API requests after allowlist revocation', async () => {
  f.access.mockResolvedValue(false);
  expect((await proxy(request('/api/meet-call/room/token'))).status).toBe(403);
});
it('rejects API requests without a verified provider session', async () => {
  f.session.mockResolvedValue({ user: null });
  expect((await proxy(request('/api/meet-call/room/token'))).status).toBe(401);
});
it('fails closed when the fresh eligibility lookup fails', async () => {
  f.access.mockRejectedValue(new Error('database unavailable'));
  expect((await proxy(request('/'))).status).toBe(503);
});
it('allows only the exact auth callback routes without a session', async () => {
  f.session.mockResolvedValue({ user: null });
  expect((await proxy(request('/api/auth/verify-app-token'))).status).toBe(200);
  expect(f.auth).not.toHaveBeenCalled();
  expect(
    (await proxy(request('/api/auth/verify-app-token/extra'))).status
  ).toBe(401);
});
it('preserves refreshed shared cookies on admitted requests', async () => {
  const response = await proxy(request('/'));
  expect(response.status).toBe(200);
  expect(f.propagate).toHaveBeenCalledOnce();
});
it('preserves central login redirects', async () => {
  f.auth.mockResolvedValue(
    NextResponse.redirect('http://localhost:7803/login')
  );
  expect((await proxy(request('/'))).headers.get('location')).toBe(
    'http://localhost:7803/login'
  );
  expect(f.access).not.toHaveBeenCalled();
});

it('returns 401 for APIs when central authentication or MFA is required', async () => {
  f.auth.mockResolvedValue(
    NextResponse.redirect('http://localhost:7803/login?mfa=required')
  );
  expect((await proxy(request('/api/meet-call/room/token'))).status).toBe(401);
  expect(f.access).not.toHaveBeenCalled();
});

it('does not bypass an unavailable MFA or provider assurance check', async () => {
  f.auth.mockResolvedValue(
    NextResponse.json({ error: 'Assurance unavailable' }, { status: 503 })
  );
  expect((await proxy(request('/sessions'))).status).toBe(503);
  expect(f.session).not.toHaveBeenCalled();
  expect(f.access).not.toHaveBeenCalled();
});

it('keeps the requested page and query through fallback sign-in', async () => {
  f.session.mockResolvedValue({ user: null });
  const response = await proxy(request('/en/sessions/room?page=2'));
  const location = new URL(response.headers.get('location')!);
  expect(location.pathname).toBe('/login');
  expect(location.searchParams.get('next')).toBe('/en/sessions/room?page=2');
});
it('passes refreshed cookies into the same page render', async () => {
  f.headers.mockReturnValue(new Headers({ cookie: 'refreshed=session' }));
  await proxy(request('/en/sessions'));
  expect(f.intl.mock.calls[0]?.[0].headers.get('cookie')).toBe(
    'refreshed=session'
  );
});

it('retains the verified shared cookie when the browser clears its host-only duplicate', async () => {
  const response = NextResponse.next({
    request: {
      headers: new Headers({ cookie: 'sb-test-auth-token=verified' }),
    },
  });
  response.headers.append(
    'set-cookie',
    'sb-test-auth-token=; Path=/; Max-Age=0'
  );
  f.auth.mockResolvedValue(response);
  // Replaying host-only deletion cannot represent the separate shared cookie.
  f.headers.mockReturnValue(new Headers());
  await proxy(request('/en/sessions'));
  expect(f.session.mock.calls[0]?.[0].headers.get('cookie')).toBe(
    'sb-test-auth-token=verified'
  );
  expect(f.intl.mock.calls[0]?.[0].headers.get('cookie')).toBe(
    'sb-test-auth-token=verified'
  );
  expect(f.propagate).toHaveBeenCalledWith(response, expect.anything());
});

it.each(['/r/code', '/api/meet-call/room/token', '/login'])(
  'checks the central signed-out fence before provider auth at %s',
  async (path) => {
    const denied = NextResponse.json(
      { error: 'App signed out' },
      { status: 401 }
    );
    f.auth.mockResolvedValue(denied);
    const req = request(path);
    req.headers.set(
      'cookie',
      '__Host-tuturuuu_app_signed_out=1; sb-shared-auth-token=fixture'
    );
    expect((await proxy(req)).status).toBe(401);
    expect(f.auth).toHaveBeenCalledWith(req);
    expect(f.session).not.toHaveBeenCalled();
    expect(f.access).not.toHaveBeenCalled();
  }
);

it('leaves every page on Parley while the Meet redirect is off', async () => {
  const response = await proxy(request('/r/code'));
  expect(response.headers.get('location')).toBeNull();
  expect(f.auth).toHaveBeenCalled();
});

it('sends pages to Meet with a 308 before authentication when on', async () => {
  vi.stubEnv('PARLEY_MEET_REDIRECT', 'on');
  const response = await proxy(request('/vi/r/code?notes=1'));
  expect(response.status).toBe(308);
  expect(response.headers.get('location')).toBe(
    'https://meet.test/vi/r/code?notes=1'
  );
  expect(f.auth).not.toHaveBeenCalled();
  // Auth callbacks and APIs stay on Parley.
  expect((await proxy(request('/api/auth/verify-app-token'))).status).toBe(200);
  expect(
    (await proxy(request('/api/meet-call/room/token'))).headers.get('location')
  ).toBeNull();
});

it('disables subdomain session writers and enforces Parley eligibility when mounted on /parley', async () => {
  f.mountedIsMounted.mockReturnValue(true);
  const mountedRequest = (path: string) =>
    new NextRequest(`https://tuturuuu.com/parley${path}`, {
      nextConfig: { basePath: '/parley' },
    });

  const verifyResp = await proxy(mountedRequest('/api/auth/verify-app-token'));
  expect(verifyResp.status).toBe(404);
  expect(verifyResp.headers.getSetCookie()).toEqual([]);

  const refreshResp = await proxy(
    mountedRequest('/api/auth/refresh-app-session')
  );
  expect(refreshResp.status).toBe(404);
  expect(refreshResp.headers.getSetCookie()).toEqual([]);

  const buildInfoResp = await proxy(mountedRequest('/api/build-info'));
  expect(buildInfoResp.status).toBe(200);
  expect(buildInfoResp.headers.getSetCookie()).toEqual([]);

  // Mounted signed-out access-denied renders without eligibility check or cookies.
  const deniedRender = await proxy(mountedRequest('/access-denied'));
  expect(deniedRender.status).toBe(200);
  expect(deniedRender.headers.getSetCookie()).toEqual([]);
  expect(f.access).not.toHaveBeenCalled();

  // Mounted protected page enforces Parley eligibility, preserves /parley basePath, and writes no cookies.
  f.access.mockResolvedValue(false);
  const deniedPage = await proxy(mountedRequest('/sessions'));
  expect(deniedPage.headers.get('location')).toBe(
    'https://tuturuuu.com/parley/access-denied'
  );
  expect(deniedPage.headers.getSetCookie()).toEqual([]);
  expect(f.propagate).not.toHaveBeenCalled();

  // Mounted eligibility lookup error fails closed with 503 and writes no cookies.
  f.access.mockRejectedValueOnce(new Error('database unavailable'));
  const outagePage = await proxy(mountedRequest('/sessions'));
  expect(outagePage.status).toBe(503);
  expect(outagePage.headers.getSetCookie()).toEqual([]);

  // Mounted API enforces mounted session + Parley eligibility with zero cookies.
  const deniedApi = await proxy(mountedRequest('/api/meet-call/room/token'));
  expect(deniedApi.status).toBe(403);
  expect(deniedApi.headers.getSetCookie()).toEqual([]);

  f.mountedResolveSession.mockResolvedValue({
    ok: false,
    error: 'Authentication required',
  });
  const unauthApi = await proxy(mountedRequest('/api/meet-call/room/token'));
  expect(unauthApi.status).toBe(401);
  expect(unauthApi.headers.getSetCookie()).toEqual([]);
});

it.each([
  [false, 'new', 1],
  [true, 'old', 0],
])(
  'checks the renewed session on its own host only (mounted %s)',
  async (mounted, expected, renewals) => {
    f.mountedIsMounted.mockReturnValue(mounted);
    f.renew.mockImplementation(async (req: NextRequest) => {
      req.cookies.set('sb-project-auth-token', 'new');
      return { res: NextResponse.next(), claims: null };
    });
    f.guard.mockImplementation(async (req: NextRequest) => {
      expect(req.cookies.get('sb-project-auth-token')?.value).toBe(expected);
      return NextResponse.json({ code: 'MFA_REQUIRED' }, { status: 403 });
    });
    const response = await proxy(
      new NextRequest('http://localhost:7834/api/meet-call/room/token', {
        headers: { cookie: 'sb-project-auth-token=old' },
      })
    );
    expect(response.status).toBe(403);
    expect(f.guard).toHaveBeenCalledOnce();
    expect(f.renew).toHaveBeenCalledTimes(renewals);
  }
);
