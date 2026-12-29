// @vitest-environment node
import { getRequestVerifiedUser } from '@tuturuuu/utils/request-verified-user';
import { accountAssuranceCredentials } from '@tuturuuu/utils/required-mfa-credentials';
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  GET,
  POST,
} from './app/api/v1/workspaces/[wsId]/time-tracking/goals/route';
import { PUT } from './app/api/v1/workspaces/[wsId]/time-tracking/threshold/route';
import { proxy } from './proxy';
import { withSessionAuth } from './lib/api-auth';

const m = vi.hoisted(() => ({
  session: vi.fn(),
  guard: vi.fn(),
  getUser: vi.fn(),
  userRpc: vi.fn(),
  adminRpc: vi.fn(),
  membership: vi.fn(),
  from: vi.fn(),
  insert: vi.fn(),
  app: vi.fn(),
  suspended: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/proxy', () => ({ updateSession: m.session }));
vi.mock('@tuturuuu/utils/required-mfa-runtime', () => ({
  enforceRequiredMfaRequest: async (req: NextRequest) => {
    for (const token of accountAssuranceCredentials(req))
      await getRequestVerifiedUser(req, token, async () => ({
        data: {
          user: {
            id: 'actor',
            factors: [{ factor_type: 'totp', status: 'verified' }],
          } as never,
        },
        error: null,
      }));
    return null;
  },
}));
vi.mock('../../../packages/auth/src/proxy/supabase-app-claims', () => ({
  createAppSessionClaimsFromSupabaseClaims: () => ({
    sub: 'actor',
    target_app: 'track',
    mfa: true,
  }),
}));
vi.mock('@tuturuuu/auth/app-session', async (original) => ({
  ...(await original<typeof import('@tuturuuu/auth/app-session')>()),
  getAppSessionTokenFromRequest: m.app,
  verifyAppSessionRequest: () => ({ ok: true, claims: { sub: 'app' } }),
  createAppSessionUser: () => ({ id: 'app' }),
  attachSupabaseAuthUser: (client: unknown) => client,
}));
vi.mock('@tuturuuu/internal-api', () => ({}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: m.guard,
  hasAuthenticatedBearerToken: (headers: Headers) =>
    headers.has('authorization'),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: () => ({ withoutPermission: () => false }),
  normalizeWorkspaceId: (id: string) => id,
  verifyWorkspaceMembershipType: m.membership,
}));
vi.mock('@tuturuuu/supabase/request/server', () => ({
  createRequestClient: () => ({
    auth: { getUser: m.getUser },
    from: m.from,
    rpc: m.userRpc,
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: () => ({ from: m.from, rpc: m.adminRpc }),
}));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  extractIPFromHeaders: () => null,
  isIPBlocked: () => null,
  buildAbuseRiskSubjects: () => [],
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: m.suspended,
}));
vi.mock('./lib/abuse-risk', () => ({
  resolveWebAbuseDecision: () => ({}),
  enforceAdaptiveStepUpChallenge: () => null,
  recordResponseAbuseSignal: vi.fn(),
}));
vi.mock('./lib/infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('./lib/rate-limit', () => ({}));
vi.mock('next-intl/middleware', () => ({ default: () => vi.fn() }));

const origin = 'https://tuturuuu.com';
const path = '/api/v1/workspaces/team/time-tracking/goals';
const request = (method = 'GET', source = origin) =>
  new NextRequest(origin + '/track' + path, {
    nextConfig: { basePath: '/track' },
    method,
    headers: {
      origin: source,
      cookie:
        'sb-test-auth-token=base64-' +
        Buffer.from(JSON.stringify({ access_token: 'fixture' })).toString(
          'base64url'
        ),
    },
    body:
      method === 'POST' ? JSON.stringify({ dailyGoalMinutes: 15 }) : undefined,
  });
async function run(req: NextRequest) {
  const res = await proxy(req);
  if (res.headers.get('x-middleware-next') !== '1') return res;
  return (req.method === 'POST' ? POST : GET)(req, {
    params: Promise.resolve({ wsId: 'team' }),
  });
}
function provider(aal: string) {
  return {
    res: NextResponse.next(),
    claims: { sub: 'actor', exp: Math.floor(Date.now() / 1000) + 3600, aal },
  };
}
afterEach(() => {
  vi.unstubAllEnvs();
});
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
  vi.resetAllMocks();
  m.session.mockResolvedValue(provider('aal2'));
  m.guard.mockResolvedValue(null);
  m.getUser.mockResolvedValue({ data: { user: { id: 'actor' } }, error: null });
  m.membership.mockResolvedValue({ ok: true });
  m.suspended.mockResolvedValue({ suspended: false });
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: () => ({ data: [] }),
    insert: m.insert.mockReturnThis(),
    maybeSingle: () => ({ data: { personal: false } }),
    single: () => ({ data: { id: 'goal' } }),
  };
  m.from.mockReturnValue(query);
});
it('loads goals through the mounted proxy with a verified account', async () => {
  expect((await run(request())).status).toBe(200);
  expect(m.guard).toHaveBeenCalledOnce();
  expect(m.getUser).toHaveBeenCalledOnce();
  expect(m.membership).toHaveBeenCalledWith(
    expect.objectContaining({ userId: 'actor', wsId: 'team' })
  );
});
it('creates a goal for the verified account', async () => {
  expect((await run(request('POST'))).status).toBe(201);
  expect(m.insert).toHaveBeenCalledWith(
    expect.objectContaining({ user_id: 'actor', ws_id: 'team' })
  );
});
it('denies a revoked session even with an identity header', async () => {
  m.getUser.mockResolvedValue({ data: { user: null }, error: new Error() });
  const req = request();
  req.headers.set('x-user-id', 'actor');
  expect((await run(req)).status).toBe(401);
  expect(m.from).not.toHaveBeenCalled();
});
it('preserves the proxy second-step refusal', async () => {
  m.guard.mockResolvedValue(
    NextResponse.json({ error: 'mfa_required' }, { status: 403 })
  );
  expect((await run(request())).status).toBe(403);
  expect(m.getUser).not.toHaveBeenCalled();
});
it('rejects nonmembers', async () => {
  m.membership.mockResolvedValue({ ok: false });
  expect((await run(request())).status).toBe(403);
  expect(m.from).not.toHaveBeenCalled();
});
it.each(['https://track.tuturuuu.com', 'https://other.example', ''])(
  'requires the shared origin for writes (%s)',
  async (source) => {
    expect((await run(request('POST', source))).status).toBe(403);
    expect(m.from).not.toHaveBeenCalled();
  }
);
const wrapped = withSessionAuth(
  async (_req, { user }) => NextResponse.json({ id: user.id }),
  { rateLimit: false }
);
it('uses the same actor in wrapped handlers', async () => {
  expect(await (await wrapped(request())).json()).toEqual({ id: 'actor' });
});
it('keeps the separate address app-only', async () => {
  const req = new NextRequest('https://track.tuturuuu.com' + path);
  expect((await wrapped(req)).status).toBe(401);
  m.app.mockReturnValue('fixture');
  expect(await (await wrapped(req)).json()).toEqual({ id: 'app' });
  expect(m.getUser).not.toHaveBeenCalled();
});

it('refuses an enrolled account with only the first factor', async () => {
  m.session.mockResolvedValue(provider('aal1'));
  expect((await run(request())).status).toBe(403);
  expect(m.from).not.toHaveBeenCalled();
});
it('refuses a suspended account', async () => {
  m.suspended.mockResolvedValue({ suspended: true });
  expect((await run(request())).status).toBe(403);
  expect(m.from).not.toHaveBeenCalled();
});

it('does not accept bearer input as a mounted cookie identity', async () => {
  const req = request();
  req.headers.set('authorization', 'Bearer fixture');
  expect((await run(req)).status).toBe(401);
  expect(m.getUser).not.toHaveBeenCalled();
});
it('refuses missing provider credentials', async () => {
  const req = request();
  req.cookies.clear();
  expect((await run(req)).status).toBe(401);
  expect(m.from).not.toHaveBeenCalled();
});

function thresholdRequest(mounted: boolean) {
  return new NextRequest(
    (mounted ? origin + '/track' : 'https://track.tuturuuu.com') +
      path.replace('/goals', '/threshold'),
    {
      nextConfig: { basePath: mounted ? '/track' : '' },
      method: 'PUT',
      headers: request().headers,
      body: JSON.stringify({
        threshold: 4,
        statusChangeGracePeriodMinutes: 15,
      }),
    }
  );
}
it('saves both settings through the mounted account in one call', async () => {
  m.userRpc.mockResolvedValue({ error: null });
  const req = thresholdRequest(true);
  expect((await proxy(req)).headers.get('x-middleware-next')).toBe('1');
  const response = await PUT(req, {
    params: Promise.resolve({ wsId: 'team' }),
  });
  expect(response.status).toBe(200);
  expect(m.userRpc).toHaveBeenCalledExactlyOnceWith(
    'update_time_tracking_threshold_settings',
    {
      p_ws_id: 'team',
      p_threshold: 4,
      p_no_approval_needed: false,
      p_status_change_grace_period_minutes: 15,
    }
  );
  expect(m.adminRpc).not.toHaveBeenCalled();
});
it('does not retry separate writes if the database rejects the app session', async () => {
  m.app.mockReturnValue('fixture');
  m.adminRpc.mockResolvedValue({ error: { message: 'Unauthorized' } });
  const response = await PUT(thresholdRequest(false), {
    params: Promise.resolve({ wsId: 'team' }),
  });
  expect(response.status).toBe(500);
  expect(m.adminRpc).toHaveBeenCalledOnce();
  expect(m.userRpc).not.toHaveBeenCalled();
  expect(m.from.mock.calls).toEqual([['workspaces']]);
});
