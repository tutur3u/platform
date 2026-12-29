import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppSessionToken } from '../app-session';
import {
  createCentralizedAuthProxy,
  refreshAppSessionForRequest,
} from './index';

const mocks = vi.hoisted(() => ({
  appClaims: vi.fn(),
  assurance: vi.fn(),
  getUserById: vi.fn(),
  updateSession: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: mocks.updateSession,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: { admin: { getUserById: mocks.getUserById } },
  }),
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/required-mfa-runtime', () => ({
  enforceRequiredMfaRequest: mocks.assurance,
}));
vi.mock('./supabase-app-claims', () => ({
  createAppSessionClaimsFromSupabaseClaims: mocks.appClaims,
}));

const SESSION = 'sb-test-auth-token';
const WEB = 'https://tuturuuu.com';
const MAIL = 'https://mail.tuturuuu.com';
// The refusal drops a cookie it could not read, on the host and on the domain.
const DROPPED = [
  `${SESSION}=; Path=/; Max-Age=0`,
  `${SESSION}=; Path=/; Max-Age=0; Domain=tuturuuu.com`,
];
const RENEWED = `${SESSION}=renewed; Path=/; Domain=tuturuuu.com`;

const load = (origin: string) =>
  new NextRequest(`${origin}/inbox`, {
    headers: { cookie: `${SESSION}=stored`, 'sec-fetch-mode': 'navigate' },
  });
const sessionCookies = (response?: Response) =>
  response?.headers
    .getSetCookie()
    .filter((cookie) => cookie.startsWith(`${SESSION}=`));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
  mocks.updateSession.mockImplementation(async () => {
    const res = NextResponse.next();
    res.headers.append('set-cookie', RENEWED);
    return { claims: { aal: 'aal1', sub: 'actor' }, res };
  });
  mocks.appClaims.mockResolvedValue({ sub: 'actor', target_app: 'mail' });
  mocks.assurance.mockImplementation(async () => {
    const refusal = NextResponse.json({}, { status: 401 });
    for (const cookie of DROPPED) refusal.headers.append('set-cookie', cookie);
    return refusal;
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('a page load that owes the second step', () => {
  it.each([
    ['Web', WEB, undefined, 'required'],
    ['an app on its own host', MAIL, undefined, 'totp'],
    [
      'an app that prefers the browser session',
      MAIL,
      { sessionMode: 'supabase-first', targetApp: 'mail' } as const,
      'totp',
    ],
  ])(
    'passes on the cookies of the refusal before the renewed session: %s',
    async (_name, origin, appSession, hint) => {
      const response = await createCentralizedAuthProxy({
        appSession,
        canonicalOrigins: [origin],
        skipApiRoutes: true,
        webAppUrl: WEB,
      })(load(origin));
      expect(response.status).toBe(307);
      const login = new URL(response.headers.get('location') ?? '');
      expect(`${login.origin}${login.pathname}`).toBe(`${WEB}/login`);
      expect(login.searchParams.get('mfa')).toBe(hint);
      expect(sessionCookies(response)).toEqual([...DROPPED, RENEWED]);
    }
  );

  it.each([
    ['reads the browser session', undefined],
    [
      'prefers the browser session',
      { sessionMode: 'supabase-first', targetApp: 'mail' } as const,
    ],
  ])(
    'keeps that order for a session in several parts: an app that %s',
    async (_name, appSession) => {
      const parts = [`${SESSION}.0`, `${SESSION}.1`];
      const dropped = parts.flatMap((name) => [
        `${name}=; Path=/; Max-Age=0`,
        `${name}=; Path=/; Max-Age=0; Domain=tuturuuu.com`,
      ]);
      const renewed = parts.map(
        (name, part) => `${name}=renewed-${part}; Path=/; Domain=tuturuuu.com`
      );
      mocks.assurance.mockImplementation(async () => {
        const refusal = NextResponse.json({}, { status: 401 });
        for (const cookie of dropped)
          refusal.headers.append('set-cookie', cookie);
        return refusal;
      });
      mocks.updateSession.mockImplementation(async () => {
        const res = NextResponse.next();
        for (const cookie of renewed) res.headers.append('set-cookie', cookie);
        return { claims: { aal: 'aal1', sub: 'actor' }, res };
      });
      const response = await createCentralizedAuthProxy({
        appSession,
        canonicalOrigins: [MAIL],
        skipApiRoutes: true,
        webAppUrl: WEB,
      })(
        new NextRequest(`${MAIL}/inbox`, {
          headers: {
            cookie: parts.map((name) => `${name}=stored`).join('; '),
            'sec-fetch-mode': 'navigate',
          },
        })
      );
      expect(response.status).toBe(307);
      expect(
        response.headers
          .getSetCookie()
          .filter((cookie) => cookie.startsWith(SESSION))
      ).toEqual([...dropped, ...renewed]);
    }
  );

  it.each([
    [MAIL, 'totp'],
    ['https://mail.example.com', 'required'],
  ])(
    'asks an app that has only its own session by its address: %s',
    async (origin, hint) => {
      vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'second-step-redirect');
      mocks.getUserById.mockResolvedValue({
        data: {
          user: {
            id: 'actor',
            app_metadata: { tuturuuu_required_mfa: { required: true } },
          },
        },
        error: null,
      });
      const { token } = createAppSessionToken({
        targetApp: 'mail',
        userId: 'actor',
      });
      const response = await createCentralizedAuthProxy({
        appSession: { sessionMode: 'supabase-first', targetApp: 'mail' },
        canonicalOrigins: [origin],
        skipApiRoutes: true,
        webAppUrl: WEB,
      })(
        new NextRequest(`${origin}/inbox`, {
          headers: {
            authorization: `Bearer ${token}`,
            'sec-fetch-mode': 'navigate',
          },
        })
      );
      expect(response.status).toBe(307);
      const login = new URL(response.headers.get('location') ?? '');
      expect(login.searchParams.get('mfa')).toBe(hint);
      expect(login.searchParams.get('returnUrl')).toContain(
        `${origin}/verify-token`
      );
      expect(mocks.updateSession).not.toHaveBeenCalled();
    }
  );

  it('gives an app that answers itself the same cookies', async () => {
    const result = await refreshAppSessionForRequest(load(MAIL), {
      sessionMode: 'supabase-first',
      targetApp: 'mail',
    });
    expect(result).toMatchObject({ error: 'MFA required', ok: false });
    expect(sessionCookies(result.response)).toEqual([...DROPPED, RENEWED]);
  });
});
