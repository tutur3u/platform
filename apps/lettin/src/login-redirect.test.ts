import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  mountedSession: vi.fn(),
  web: vi.fn(),
  supabase: vi.fn(),
  propagate: vi.fn(),
}));
vi.mock('@tuturuuu/auth/app-session', () => ({
  clearSupabaseAuthCookies: (_request: unknown, response: unknown) => response,
  hasWebAppSessionTokenFromRequest: mocks.web,
  hasSupportedSupabaseAuthCookie: mocks.supabase,
}));
vi.mock('@tuturuuu/auth/proxy', async () => ({
  ...(await vi.importActual('../../../packages/auth/src/proxy/redirect-path')),
  ...(await vi.importActual('../../../packages/auth/src/proxy/mfa-failure')),
  createMountedAppAuth: () => ({
    isMounted: (request: NextRequest) =>
      request.nextUrl.origin === 'https://tuturuuu.com' &&
      request.nextUrl.basePath === '/lettin',
    resolveSession: mocks.mountedSession,
  }),
  refreshAppSessionForRequest: mocks.refresh,
  propagateAuthCookies: mocks.propagate,
}));
vi.mock('./constants/common', () => ({
  BASE_URL: 'https://lettin.synthetic.test',
  WEB_APP_URL: 'https://web.synthetic.test',
}));

import { getLoginRedirect, normalizeMountedNextPath } from './login-redirect';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.refresh.mockResolvedValue({ ok: false, error: 'Missing app session' });
  mocks.mountedSession.mockResolvedValue({
    ok: false,
    error: 'Shared session unavailable',
  });
  mocks.web.mockReturnValue(false);
  mocks.supabase.mockReturnValue(false);
});

it('returns an HTTP 307 to central login with a sanitized return URL', async () => {
  const response = await getLoginRedirect(
    new NextRequest('https://lettin.synthetic.test/login?next=/workspace/wiki')
  );
  expect(response.status).toBe(307);
  expect(await response.text()).toBe('');
  const location = new URL(response.headers.get('location')!);
  expect(location.origin).toBe('https://web.synthetic.test');
  expect(location.pathname).toBe('/login');
  const returnUrl = new URL(location.searchParams.get('returnUrl')!);
  expect(returnUrl.origin).toBe('https://lettin.synthetic.test');
  expect(returnUrl.pathname).toBe('/verify-token');
  expect(returnUrl.searchParams.get('nextUrl')).toBe('/workspace/wiki');
});

it.each(['web', 'supabase'] as const)(
  'waits for verified %s identity and keeps HTTP redirect semantics',
  async (marker) => {
    let finish!: (value: unknown) => void;
    mocks.refresh.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    mocks[marker].mockReturnValue(true);
    const cookieResponse = NextResponse.next();
    const requestHeaders = new Headers({ 'x-synthetic': 'verified' });
    let settled = false;
    const pending = getLoginRedirect(
      new NextRequest(
        'https://lettin.synthetic.test/login?next=/workspace/wiki'
      )
    ).then((response) => {
      settled = true;
      return response;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    finish({
      ok: true,
      claims: { sub: 'synthetic' },
      response: cookieResponse,
      requestHeaders,
    });
    const response = await pending;
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://lettin.synthetic.test/workspace/wiki'
    );
    expect(await response.text()).toBe('');
    expect(mocks[marker]).toHaveBeenCalledWith({ headers: requestHeaders });
    expect(mocks.propagate).toHaveBeenCalledWith(cookieResponse, response);
    expect(mocks.refresh).toHaveBeenCalledWith(expect.any(NextRequest), {
      requireWebAppSession: true,
      sessionMode: 'supabase-first',
      targetApp: 'lettin',
    });
  }
);

it('forces central login for explicit refresh without trusting old claims', async () => {
  mocks.web.mockReturnValue(true);
  const response = await getLoginRedirect(
    new NextRequest(
      'https://lettin.synthetic.test/login?next=/workspace&refresh=1'
    )
  );
  expect(response.status).toBe(307);
  expect(new URL(response.headers.get('location')!).origin).toBe(
    'https://web.synthetic.test'
  );
  expect(mocks.refresh).not.toHaveBeenCalled();
});

it.each([
  {
    error: 'MFA required',
    status: 403,
    code: 'MFA_REQUIRED',
    message: 'MFA verification required',
  },
  {
    error: 'Account assurance unavailable',
    status: 503,
    code: 'AUTH_UNAVAILABLE',
    message: 'Unable to verify account security',
  },
])(
  'returns a terminal assurance failure: $error',
  async ({ error, status, code, message }) => {
    mocks.web.mockReturnValue(true);
    mocks.refresh.mockResolvedValue({ ok: false, error });
    const response = await getLoginRedirect(
      new NextRequest('https://lettin.synthetic.test/login')
    );
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ code, error: message });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(mocks.propagate).not.toHaveBeenCalled();
  }
);

it('does not admit app claims without a shared browser marker', async () => {
  mocks.refresh.mockResolvedValue({
    ok: true,
    claims: { sub: 'synthetic' },
    response: NextResponse.next(),
  });
  const response = await getLoginRedirect(
    new NextRequest('https://lettin.synthetic.test/login')
  );
  expect(response.status).toBe(307);
  expect(new URL(response.headers.get('location')!).origin).toBe(
    'https://web.synthetic.test'
  );
});

it.each([
  'https://hostile.synthetic.test/private',
  '//hostile.synthetic.test/private',
  '/login',
])('normalizes an unsafe or looping destination %s', async (next) => {
  const request = new URL('https://lettin.synthetic.test/login');
  request.searchParams.set('next', next);
  const response = await getLoginRedirect(new NextRequest(request));
  const location = new URL(response.headers.get('location')!);
  expect(response.status).toBe(307);
  expect(
    new URL(location.searchParams.get('returnUrl')!).searchParams.get('nextUrl')
  ).toBe('/');
});

it('preserves failure response cookie headers without assuming NextResponse', async () => {
  const failed = new Response(null, {
    headers: { 'set-cookie': 'synthetic-recovery=ready; Path=/; HttpOnly' },
  });
  mocks.refresh.mockResolvedValue({
    ok: false,
    error: 'MFA required',
    response: failed,
  });
  const response = await getLoginRedirect(
    new NextRequest('https://lettin.synthetic.test/login')
  );
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({
    code: 'MFA_REQUIRED',
    error: 'MFA verification required',
  });
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('location')).toBeNull();
  expect(response.headers.getSetCookie()).toContain(
    'synthetic-recovery=ready; Path=/; HttpOnly'
  );
  expect(mocks.propagate).not.toHaveBeenCalled();
});

it('keeps unavailable refresh distinct from a new login', async () => {
  mocks.refresh.mockResolvedValue({
    ok: false,
    error: 'App session refresh unavailable',
  });
  const response = await getLoginRedirect(
    new NextRequest('https://lettin.synthetic.test/login')
  );
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    code: 'APP_SESSION_REFRESH_UNAVAILABLE',
    error: 'App session refresh temporarily unavailable',
  });
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('location')).toBeNull();
  expect(response.headers.get('set-cookie')).toBeNull();
  expect(mocks.propagate).not.toHaveBeenCalled();
});

function mountedLoginRequest(search = '') {
  return new NextRequest(
    `https://tuturuuu.com/lettin/login${search ? `?${search}` : ''}`,
    { nextConfig: { basePath: '/lettin' } }
  );
}

it('keeps mounted /lettin login returnUrl on the apex mount with zero cookie writes', async () => {
  const response = await getLoginRedirect(
    mountedLoginRequest('next=%2Fworkspace%2Fwiki%3Ftab%3D1')
  );
  expect(response.status).toBe(307);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.getSetCookie()).toEqual([]);
  const location = new URL(response.headers.get('location')!);
  expect(location.origin).toBe('https://tuturuuu.com');
  expect(location.pathname).toBe('/login');
  const returnUrl = new URL(location.searchParams.get('returnUrl')!);
  expect(returnUrl.origin).toBe('https://tuturuuu.com');
  expect(returnUrl.pathname).toBe('/lettin/verify-token');
  expect(returnUrl.searchParams.get('nextUrl')).toBe('/workspace/wiki?tab=1');
  expect(mocks.refresh).not.toHaveBeenCalled();
  expect(mocks.propagate).not.toHaveBeenCalled();
});

it('redirects a signed-in mounted /lettin login back inside /lettin keeping only non-expiring provider refreshes', async () => {
  const sessionResponse = NextResponse.next();
  sessionResponse.headers.append(
    'set-cookie',
    'sb-proj-auth-token=rotated; Path=/; HttpOnly; Max-Age=3600'
  );
  sessionResponse.headers.append(
    'set-cookie',
    'sb-other-auth-token=; Path=/; Max-Age=0'
  );
  mocks.mountedSession.mockResolvedValue({
    ok: true,
    claims: { sub: 'verified' },
    response: sessionResponse,
  });
  const response = await getLoginRedirect(
    mountedLoginRequest('next=%2Flettin%2Fworkspace%2Fwiki%3Ftab%3D2')
  );
  expect(response.status).toBe(307);
  expect(response.headers.get('location')).toBe(
    'https://tuturuuu.com/lettin/workspace/wiki?tab=2'
  );
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(mocks.propagate).toHaveBeenCalledTimes(1);
  const carrier = mocks.propagate.mock.calls[0]?.[0] as NextResponse;
  expect(carrier.headers.getSetCookie()).toEqual([
    'sb-proj-auth-token=rotated; Path=/; HttpOnly; Max-Age=3600',
  ]);
});

it('drops expiring deletions when mounted login fails MFA or assurance', async () => {
  const failed = new Response(null, {
    headers: { 'set-cookie': 'sb-auth-token=; Max-Age=0; Path=/' },
  });
  mocks.mountedSession.mockResolvedValue({
    ok: false,
    error: 'MFA required',
    response: failed,
  });
  const response = await getLoginRedirect(mountedLoginRequest());
  expect(response.status).toBe(403);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.getSetCookie()).toEqual([]);
  expect(response.headers.get('location')).toBeNull();
});

it.each([
  'https://evil.synthetic.test/steal',
  'https://tuturuuu.com/admin',
  'https://tuturuuu.com/lettin-evil/wiki',
  'https://lettin.tuturuuu.com/workspace',
  'https://user:pass@tuturuuu.com/lettin/wiki',
  'http://tuturuuu.com/lettin/wiki',
  '//evil.synthetic.test/steal',
  '/\\evil.synthetic.test',
  '/../admin',
  '/%2e%2e/admin',
  '/%252e%252e/admin',
  '/%2f/evil.synthetic.test',
  'javascript:alert(1)',
  '/login',
  '/lettin/verify-token',
  '/en/login?next=https%3A%2F%2Ftuturuuu.com%2Fadmin',
  '/%ZZ',
])('fences unsafe mounted next destination %s to /', (unsafe) => {
  expect(normalizeMountedNextPath(unsafe, '/lettin')).toBe('/');
});

it.each([
  ['/workspace/wiki?tab=1', '/workspace/wiki?tab=1'],
  ['/lettin/workspace/wiki?tab=1', '/workspace/wiki?tab=1'],
  ['https://tuturuuu.com/lettin/workspace/wiki?tab=1', '/workspace/wiki?tab=1'],
  ['/lettin', '/'],
  ['/login?next=%2Fworkspace%2Fwiki', '/workspace/wiki'],
])('preserves safe mounted next destination %s as %s', (input, expected) => {
  expect(normalizeMountedNextPath(input, '/lettin')).toBe(expected);
});

const pageLoad = (url: string, basePath?: string) =>
  new NextRequest(url, {
    headers: { 'sec-fetch-mode': 'navigate' },
    ...(basePath && { nextConfig: { basePath } }),
  });

it('sends a page load of the sign-in page to the second step', async () => {
  mocks.refresh.mockResolvedValue({
    ok: false,
    error: 'MFA required',
    response: new Response(null, {
      headers: { 'set-cookie': 'sb-proj-auth-token=renewed; Path=/' },
    }),
  });
  const response = await getLoginRedirect(
    pageLoad('https://lettin.synthetic.test/login?next=/workspace/wiki')
  );
  expect(response.status).toBe(307);
  const login = new URL(response.headers.get('location')!);
  expect(`${login.origin}${login.pathname}`).toBe(
    'https://web.synthetic.test/login'
  );
  expect(login.searchParams.get('mfa')).toBe('required');
  const back = new URL(login.searchParams.get('returnUrl')!);
  expect(`${back.origin}${back.pathname}`).toBe(
    'https://lettin.synthetic.test/verify-token'
  );
  expect(back.searchParams.get('nextUrl')).toBe('/workspace/wiki');
  expect(response.headers.getSetCookie()).toEqual([
    'sb-proj-auth-token=renewed; Path=/',
  ]);
});

it('sends a page load of the mounted sign-in page to the second step', async () => {
  mocks.mountedSession.mockResolvedValue({ ok: false, error: 'MFA required' });
  const response = await getLoginRedirect(
    pageLoad(
      'https://tuturuuu.com/lettin/login?next=%2Fworkspace%2Fwiki',
      '/lettin'
    )
  );
  expect(response.status).toBe(307);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  const login = new URL(response.headers.get('location')!);
  expect(`${login.origin}${login.pathname}`).toBe('https://tuturuuu.com/login');
  expect(login.searchParams.get('mfa')).toBe('totp');
  const back = new URL(login.searchParams.get('returnUrl')!);
  expect(`${back.origin}${back.pathname}`).toBe(
    'https://tuturuuu.com/lettin/verify-token'
  );
  expect(back.searchParams.get('nextUrl')).toBe('/workspace/wiki');
});
