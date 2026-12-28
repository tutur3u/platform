import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { proxy } from './proxy';
import { createFunctionProxy } from './runtime/function-proxy';

const mocks = vi.hoisted(() => ({
  updateSession: vi.fn(),
  getClaims: vi.fn(),
  getUser: vi.fn(),
  functionDispatch: vi.fn(),
}));

vi.mock('./constants/app-urls', () => ({
  BASE_URL: 'https://tuturuuu.com/mind',
  WEB_APP_URL: 'https://tuturuuu.com',
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: mocks.updateSession,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    // No approval on the phone.
    const query: Record<string, unknown> = {
      maybeSingle: async () => ({ data: null, error: null }),
    };
    for (const method of ['select', 'eq', 'not', 'order', 'limit'])
      query[method] = () => query;
    return {
      auth: { getClaims: mocks.getClaims, getUser: mocks.getUser },
      from: () => query,
    };
  },
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: vi.fn(),
}));
vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));
vi.mock('next-intl/navigation', () => ({
  createNavigation: () => ({}),
}));
vi.mock('../../../packages/start-bridge/src/next/function-proxy', () => ({
  createFunctionProxy: () => mocks.functionDispatch,
}));

const user = {
  id: 'fixture-user',
  email: 'mind@example.test',
  email_confirmed_at: '2026-11-01T00:00:00Z',
  app_metadata: {},
  factors: [{ factor_type: 'totp', status: 'verified' }],
};
const providerCookie = Buffer.from(
  JSON.stringify({ access_token: 'eyJfixture-provider-token' })
).toString('base64url');

function request(path: string) {
  return new NextRequest(`https://tuturuuu.com/mind${path}`, {
    nextConfig: { basePath: '/mind' },
    headers: {
      cookie: `sb-fixture-auth-token=base64-${providerCookie}`,
      host: 'tuturuuu.com',
    },
  });
}

describe('mounted Mind provider assurance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.test');
    mocks.getUser.mockResolvedValue({ data: { user }, error: null });
    mocks.functionDispatch.mockImplementation(() => NextResponse.next());
  });

  afterEach(() => vi.unstubAllEnvs());

  it('keeps a fenced board private and delegates re-entry to Web without refreshing', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const fenced = (path: string) => {
      const req = request(path);
      req.cookies.set('__Host-tuturuuu_app_signed_out', '1');
      return proxy(req);
    };
    const board = await fenced('/boards/demo?view=tree');
    expect(board.status).toBe(307);
    const login = new URL(board.headers.get('location')!);
    expect(login.pathname).toBe('/mind/login');
    expect(login.searchParams.get('next')).toBe('/boards/demo?view=tree');
    const landing = await fenced('/login' + login.search);
    expect(landing.status).toBe(401);
    expect(landing.headers.has('location')).toBe(false);
    const verify = await fenced('/verify-token?nextUrl=%2Fmind%2Fboards');
    expect(verify.status).toBe(307);
    const central = new URL(verify.headers.get('location')!);
    expect(central.origin + central.pathname).toBe(
      'https://tuturuuu.com/login'
    );
    const callback = new URL(central.searchParams.get('returnUrl')!);
    expect(callback.origin + callback.pathname).toBe(
      'https://tuturuuu.com/mind/verify-token'
    );
    expect(callback.searchParams.get('nextUrl')).toBe('/mind/boards');
    for (const response of [board, landing, verify]) {
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.getSetCookie()).toEqual([]);
    }
    expect(mocks.updateSession).not.toHaveBeenCalled();
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it.each([
    ['aal1', 403],
    ['aal2', 200],
  ] as const)(
    'applies %s to both a page and server function',
    async (aal, status) => {
      const now = Math.floor(Date.now() / 1000);
      const claims = {
        sub: user.id,
        exp: now + 600,
        aal,
        session_id: 'fixture-session',
        amr: [{ method: aal === 'aal2' ? 'totp' : 'password', timestamp: now }],
      };
      mocks.updateSession.mockImplementation(async () => ({
        res: NextResponse.next(),
        claims,
      }));
      mocks.getClaims.mockResolvedValue({ data: { claims }, error: null });

      const page = await proxy(request('/boards'));
      const runFunction = createFunctionProxy({ targetApp: 'mind' });
      const serverFunction = await runFunction(request('/_serverFn/id'));
      for (const [surface, response] of Object.entries({
        page,
        serverFunction,
      })) {
        expect(
          response.status,
          `${surface}: ${response.headers.get('location')}`
        ).toBe(status);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        expect(response.headers.getSetCookie()).toEqual([]);
      }
      if (status === 200) {
        expect(page.headers.get('x-middleware-next')).toBe('1');
        expect(mocks.functionDispatch).toHaveBeenCalledOnce();
      } else {
        expect(mocks.functionDispatch).not.toHaveBeenCalled();
      }
    }
  );
});
