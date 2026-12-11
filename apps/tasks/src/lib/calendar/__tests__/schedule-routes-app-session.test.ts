import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const WS_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TASK_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '33333333-3333-4333-8333-333333333333';

const mocks = vi.hoisted(() => ({
  appSessionToken: null as string | null,
  audience: 'tasks',
  cookieUser: null as { id: string } | null,
  membershipClients: [] as unknown[],
  // Tables read through the service-role client app-session admission builds.
  sessionAdminTables: [] as string[],
  scheduleTask: vi.fn(),
}));

function stubClient(kind: string, onFrom?: (table: string) => void) {
  const result = { data: null, error: null };
  const chain: any = new Proxy(() => chain, {
    get: (_target, key) =>
      key === 'then'
        ? (resolve: (value: unknown) => unknown) => resolve(result)
        : key === 'single' || key === 'maybeSingle'
          ? async () => result
          : () => chain,
  });
  return {
    kind,
    from: (table: string) => {
      onFrom?.(table);
      return chain;
    },
  };
}

const ADMIN_CLIENT = stubClient('service-role');
const COOKIE_CLIENT = stubClient('cookie');
const SESSION_ADMIN_CLIENT = stubClient('session-service-role', (table) =>
  mocks.sessionAdminTables.push(table)
);

vi.mock('@tuturuuu/auth/app-session', () => ({
  attachSupabaseAuthUser: () => SESSION_ADMIN_CLIENT,
  createAppSessionUser: (claims: { sub: string }) => ({
    created_at: '2026-01-01T00:00:00.000Z',
    id: claims.sub,
  }),
  getAppSessionTokenFromRequest: () => mocks.appSessionToken,
  verifyAppSessionRequest: () => ({
    claims: {
      iat: 1,
      origin_app: 'web',
      sub: USER_ID,
      target_app: mocks.audience,
    },
    ok: true,
  }),
}));
vi.mock('@tuturuuu/auth/supabase-session-user', () => ({
  resolveSupabaseSessionRequest: async () =>
    mocks.cookieUser
      ? { authError: null, supabase: COOKIE_CLIENT, user: mocks.cookieUser }
      : { authError: new Error('No session'), supabase: null, user: null },
}));
vi.mock('@tuturuuu/auth/cli-session', () => ({
  CLI_APP_ACCESS_SCOPE: 'cli:access',
  CLI_APP_TARGET_APP: 'cli',
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ADMIN_CLIENT,
  createClient: async () => COOKIE_CLIENT,
  // createClient isolates every request that carries an app-session token.
  isAppSessionIsolatedClient: () => mocks.appSessionToken !== null,
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  buildAbuseRiskSubjects: () => [],
  extractIPFromHeaders: () => '203.0.113.7',
  isIPBlocked: async () => null,
  recordApiAuthFailure: vi.fn(),
}));
vi.mock('@tuturuuu/utils/abuse-protection/backend-rate-limit', () => ({
  cascadeBackendRateLimitToProxyBan: vi.fn(),
  isBackendRateLimitError: () => false,
}));
vi.mock('@tuturuuu/utils/abuse-protection/edge-trust', () => ({
  writeVerifiedSessionCacheForSubjects: vi.fn(),
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: async () => ({ suspended: false }),
}));
vi.mock('@tuturuuu/utils/ai-temp-auth', () => ({
  validateAiTempAuthRequest: async () => ({ status: 'missing' }),
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  hasAuthenticatedApiSession: () => false,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  // Only a real Supabase session can see its own membership; the cookie
  // client of an app-session request is anonymous.
  verifyWorkspaceMembershipType: vi.fn(
    async ({ supabase }: { supabase: unknown }) => {
      mocks.membershipClients.push(supabase);
      return mocks.cookieUser || supabase === SESSION_ADMIN_CLIENT
        ? { ok: true }
        : { ok: false };
    }
  ),
}));
vi.mock('@/lib/abuse-risk', () => ({
  enforceAdaptiveStepUpChallenge: async () => null,
  getAdaptiveRateLimitConfig: (config: unknown) => ({ config }),
  recordResponseAbuseSignal: vi.fn(),
  resolveWebAbuseDecision: async () => ({
    subjects: [],
    tier: 'standard',
    trustMultiplier: 1,
  }),
}));
vi.mock('@/lib/infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ allowed: true, headers: {} }),
}));
vi.mock('@/lib/calendar/task-scheduler', () => ({
  scheduleTask: mocks.scheduleTask,
}));

import { resetRecentIpClears } from '@tuturuuu/utils/abuse-protection/recent-ip-block';

type RouteHandler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>;

function request(path: string) {
  return new Request(`https://tasks.example.com${path}`, {
    method: 'POST',
  }) as unknown as NextRequest;
}

async function postWorkspaceSchedule() {
  const { POST } =
    await import('@/app/api/v1/workspaces/[wsId]/tasks/[taskId]/schedule/route');
  return (POST as unknown as RouteHandler)(
    request(`/api/v1/workspaces/${WS_ID}/tasks/${TASK_ID}/schedule`),
    { params: Promise.resolve({ wsId: WS_ID, taskId: TASK_ID }) }
  );
}

async function postPersonalSchedule() {
  const { POST } =
    await import('@/app/api/v1/users/me/tasks/[taskId]/schedule/route');
  return (POST as unknown as RouteHandler)(
    request(`/api/v1/users/me/tasks/${TASK_ID}/schedule`),
    { params: Promise.resolve({ taskId: TASK_ID }) }
  );
}

describe('task schedule POST admission', () => {
  beforeEach(() => {
    resetRecentIpClears();
    mocks.appSessionToken = null;
    mocks.audience = 'tasks';
    mocks.cookieUser = null;
    mocks.membershipClients = [];
    mocks.sessionAdminTables = [];
    mocks.scheduleTask.mockReset();
  });

  it.each([
    ['workspace', 'tasks', postWorkspaceSchedule],
    ['workspace', 'calendar', postWorkspaceSchedule],
    ['personal', 'tasks', postPersonalSchedule],
    ['personal', 'calendar', postPersonalSchedule],
  ])(
    '%s route refuses a %s-audience app-session bearer',
    async (_name, audience, post) => {
      mocks.appSessionToken = 'app-session-bearer';
      mocks.audience = audience;

      const response = await post();

      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(mocks.scheduleTask).not.toHaveBeenCalled();
      expect(mocks.sessionAdminTables).toEqual([]);
      expect(mocks.membershipClients).not.toContain(SESSION_ADMIN_CLIENT);
    }
  );

  it('workspace route keeps the Supabase cookie session path', async () => {
    mocks.cookieUser = { id: USER_ID };

    await postWorkspaceSchedule();

    expect(mocks.membershipClients).toEqual([COOKIE_CLIENT]);
  });
});
