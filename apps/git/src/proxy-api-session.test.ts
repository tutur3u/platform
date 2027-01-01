import { NextRequest, NextResponse } from '@tuturuuu/start-bridge/next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  appClaims: vi.fn(),
  assurance: vi.fn(),
  factors: vi.fn(),
  guardApiProxyRequest: vi.fn(),
  updateSession: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: mocks.updateSession,
}));
vi.mock('@tuturuuu/utils/required-mfa-runtime', () => ({
  enforceRequiredMfaRequest: mocks.assurance,
}));
vi.mock(
  '../../../packages/auth/src/proxy/verified-request-user',
  async (actual) => ({
    ...(await actual<
      typeof import('../../../packages/auth/src/proxy/verified-request-user')
    >()),
    peekVerifiedTotpFactor: mocks.factors,
  })
);
vi.mock('../../../packages/auth/src/proxy/supabase-app-claims', () => ({
  createAppSessionClaimsFromSupabaseClaims: mocks.appClaims,
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: (
    ...args: Parameters<typeof mocks.guardApiProxyRequest>
  ) => mocks.guardApiProxyRequest(...args),
  hasAuthenticatedBearerToken: () => false,
}));
vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

import { proxy } from './proxy';

const PROFILE = '/api/v1/users/me/profile';
const SESSION = [
  'sb-nzamlzqfdwaaxdefwraj-auth-token.0=base64-first',
  'sb-nzamlzqfdwaaxdefwraj-auth-token.1=second',
];
const now = new Date('2026-12-18T04:00:00Z');
const exp = Math.floor(now.getTime() / 1000) + 3600;

function ownHost(cookies: string[], headers: Record<string, string> = {}) {
  return new NextRequest(`https://git.tuturuuu.com${PROFILE}`, {
    headers: { ...headers, cookie: cookies.join('; ') },
  });
}

function mount(cookies: string[], headers: Record<string, string> = {}) {
  return new NextRequest(`https://tuturuuu.com/git${PROFILE}`, {
    headers: { ...headers, cookie: cookies.join('; ') },
    nextConfig: { basePath: '/git' },
  });
}

/** The request a rewrite forwards: header names and the forwarded cookies. */
function forwarded(response: Response) {
  expect(response.headers.get('x-middleware-rewrite')).toMatch(
    new RegExp(`${PROFILE}$`, 'u')
  );
  const names = (response.headers.get('x-middleware-override-headers') ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
    .sort();
  const cookie = response.headers.get('x-middleware-request-cookie') ?? '';
  return {
    authorization: response.headers.get('x-middleware-request-authorization'),
    cookieNames: cookie
      .split(';')
      .map((part) => part.trim().split('=')[0])
      .filter(Boolean)
      .sort(),
    headerNames: names.filter((name) => name !== 'host'),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.clearAllMocks();
  vi.stubEnv(
    'NEXT_PUBLIC_SUPABASE_URL',
    'https://nzamlzqfdwaaxdefwraj.supabase.co'
  );
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-only-signing-secret');
  mocks.guardApiProxyRequest.mockResolvedValue(null);
  mocks.updateSession.mockResolvedValue({
    claims: { aal: 'aal1', exp, sub: 'provider-user' },
    res: NextResponse.next(),
  });
  mocks.assurance.mockResolvedValue(null);
  mocks.factors.mockReturnValue(false);
  mocks.appClaims.mockResolvedValue({
    exp,
    sub: 'provider-user',
    target_app: 'git',
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('Git /api requests forwarded to Web', () => {
  it('forwards from its own host the request the mount forwards for the same session', async () => {
    const appCredentials = [
      'tuturuuu_app_session=ttr_app_stale',
      'tuturuuu_web_app_session=ttr_app_stale_web',
    ];
    const headers = {
      accept: 'application/json',
      authorization: 'Bearer ttr_app_client_supplied',
    };
    const own = forwarded(
      await proxy(ownHost([...SESSION, ...appCredentials], headers))
    );
    const mounted = forwarded(
      await proxy(mount([...SESSION, ...appCredentials], headers))
    );

    expect(own).toEqual(mounted);
    expect(own.authorization).toBeNull();
    expect(own.headerNames).not.toContain('authorization');
    expect(own.headerNames).toContain('accept');
    expect(own.cookieNames).toEqual([
      'sb-nzamlzqfdwaaxdefwraj-auth-token.0',
      'sb-nzamlzqfdwaaxdefwraj-auth-token.1',
    ]);
    expect(mocks.updateSession).toHaveBeenCalledTimes(2);
  });

  it('forwards no cookie but the verified provider session from its own host', async () => {
    const own = forwarded(
      await proxy(
        ownHost([
          ...SESSION,
          'NEXT_LOCALE=vi',
          'sb-otherproject-auth-token=foreign',
          'sb-nzamlzqfdwaaxdefwraj-auth-token-code-verifier=pkce',
        ])
      )
    );
    expect(own.cookieNames).toEqual([
      'sb-nzamlzqfdwaaxdefwraj-auth-token.0',
      'sb-nzamlzqfdwaaxdefwraj-auth-token.1',
    ]);
    expect(own.authorization).toBeNull();
  });

  it('forwards the renewed provider session, not the expired one', async () => {
    mocks.updateSession.mockImplementation(async (req: NextRequest) => {
      req.cookies.set('sb-nzamlzqfdwaaxdefwraj-auth-token.0', 'base64-renewed');
      req.cookies.set('sb-nzamlzqfdwaaxdefwraj-auth-token.1', '');
      const res = NextResponse.next();
      res.cookies.set('sb-nzamlzqfdwaaxdefwraj-auth-token.0', 'base64-renewed');
      return { claims: { aal: 'aal1', exp, sub: 'provider-user' }, res };
    });
    const response = await proxy(ownHost(SESSION));
    expect(response.headers.get('x-middleware-request-cookie')).toBe(
      'sb-nzamlzqfdwaaxdefwraj-auth-token.0=base64-renewed'
    );
    expect(response.headers.getSetCookie().join('\n')).toContain(
      'base64-renewed'
    );
  });

  it.each([
    ['no provider session', [] as string[], undefined],
    [
      'only an app-session bearer and cookie',
      ['tuturuuu_app_session=ttr_app_valid_looking'],
      'Bearer ttr_app_valid_looking',
    ],
    [
      'a provider session for another project',
      ['sb-otherproject-auth-token=foreign'],
      undefined,
    ],
  ])('forwards nothing with %s', async (_label, cookies, authorization) => {
    const response = await proxy(
      ownHost(cookies, authorization ? { authorization } : {})
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(mocks.updateSession).not.toHaveBeenCalled();
  });

  it.each([
    ['unverified', { claims: null, res: NextResponse.next() }, 401],
    [
      'expired',
      {
        claims: { aal: 'aal1', exp: exp - 7200, sub: 'provider-user' },
        res: NextResponse.next(),
      },
      401,
    ],
  ])('forwards nothing for an %s session', async (_label, session, status) => {
    mocks.updateSession.mockResolvedValue(session);
    const response = await proxy(
      ownHost(SESSION, { authorization: 'Bearer ttr_app_client_supplied' })
    );
    expect(response.status).toBe(status);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(mocks.appClaims).not.toHaveBeenCalled();
  });

  it('refuses a session that owes MFA without forwarding it', async () => {
    mocks.factors.mockReturnValue(true);
    const response = await proxy(ownHost(SESSION));
    expect(response.status).toBe(403);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  });
});
