import { createAppSessionToken } from '@tuturuuu/auth/app-session';
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Drives the real withSessionAuth, app-session verification and
// @tuturuuu/supabase createClient. Only the Supabase SDK constructors are
// stubbed: each stub client answers like RLS would for its credential, so an
// anonymous client sees no rows and a service-role or cookie session does.

const WS_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PERSONAL_WS_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TASK_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const PUBLISHABLE_KEY = 'sb_publishable_test';
const SECRET_KEY = 'sb_secret_test';
const SUPABASE_COOKIE = 'sb-127-auth-token=cookie-session';

type Kind = 'anon' | 'cookie' | 'service-role' | 'user-bearer';

const mocks = vi.hoisted(() => ({
  cookieClients: 0,
  reads: [] as Array<{ kind: string; table: string }>,
  scheduleTask: vi.fn(),
  scheduleClientKinds: [] as string[],
}));

const ROWS: Record<string, unknown> = {
  task_user_scheduling_settings: {
    calendar_hours: 'work_hours',
    is_splittable: false,
    total_duration: 2,
  },
  tasks: {
    id: TASK_ID,
    name: 'Plan',
    task_lists: { id: 'list', workspace_boards: { ws_id: WS_ID } },
  },
  workspace_members: { type: 'MEMBER' },
  workspaces: { id: PERSONAL_WS_ID },
};

function stubClient(kind: Kind) {
  const chainFor = (table: string) => {
    const row = kind === 'anon' ? null : (ROWS[table] ?? null);
    const chain: any = new Proxy(() => chain, {
      get: (_target, key) => {
        if (key === 'then') {
          return (resolve: (value: unknown) => unknown) =>
            resolve({ data: [], error: null });
        }
        if (key === 'single' || key === 'maybeSingle') {
          return async () => ({ data: row, error: null });
        }
        return () => chain;
      },
    });
    return chain;
  };
  return {
    kind,
    auth: {
      getUser: async () => ({
        data: { user: kind === 'cookie' ? { id: USER_ID } : null },
        error: null,
      }),
    },
    from: (table: string) => {
      mocks.reads.push({ kind, table });
      return chainFor(table);
    },
  };
}

// @supabase/ssr is a dependency of @tuturuuu/supabase, not of this app, so
// the mock names the copy that package resolves.
vi.mock(
  '../../../../../../packages/supabase/node_modules/@supabase/ssr',
  () => ({
    createBrowserClient: (
      _url: string,
      key: string,
      options?: { global?: { headers?: Record<string, string> } }
    ) => {
      if (key === SECRET_KEY) return stubClient('service-role');
      const authorization = options?.global?.headers?.Authorization;
      return stubClient(
        authorization === `Bearer ${PUBLISHABLE_KEY}` ? 'anon' : 'user-bearer'
      );
    },
    createServerClient: (_url: string, key: string) => {
      if (key === SECRET_KEY) return stubClient('service-role');
      mocks.cookieClients += 1;
      return stubClient('cookie');
    },
  })
);
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
    getAll: () => [{ name: 'sb-127-auth-token', value: 'cookie-session' }],
    set: () => {},
  }),
  headers: async () => new Headers(),
}));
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
  scheduleTask: (supabase: { kind: string }, ...rest: unknown[]) => {
    mocks.scheduleClientKinds.push(supabase.kind);
    return mocks.scheduleTask(supabase, ...rest);
  },
}));

import { resetRecentIpClears } from '@tuturuuu/utils/abuse-protection/recent-ip-block';

type RouteHandler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>;

const PERSONAL_PATH = `/api/v1/users/me/tasks/${TASK_ID}/schedule`;
const WORKSPACE_PATH = `/api/v1/workspaces/${WS_ID}/tasks/${TASK_ID}/schedule`;

function appSessionBearer(targetApp: 'calendar' | 'tasks') {
  return createAppSessionToken({
    email: 'member@example.com',
    scopes: ['internal-app:session'],
    targetApp,
    userId: USER_ID,
  }).token;
}

function request(
  method: string,
  path: string,
  { bearer, body }: { bearer?: string; body?: unknown } = {}
) {
  const headers = new Headers({ cookie: SUPABASE_COOKIE });
  if (bearer) headers.set('authorization', `Bearer ${bearer}`);
  if (body) headers.set('content-type', 'application/json');
  return new Request(`https://tasks.example.com${path}`, {
    body: body ? JSON.stringify(body) : undefined,
    headers,
    method,
  }) as unknown as NextRequest;
}

async function call(
  method: 'GET' | 'PATCH' | 'POST',
  route: 'personal' | 'workspace',
  options: { bearer?: string; body?: unknown } = {}
) {
  const mod =
    route === 'personal'
      ? await import('@/app/api/v1/users/me/tasks/[taskId]/schedule/route')
      : await import('@/app/api/v1/workspaces/[wsId]/tasks/[taskId]/schedule/route');
  const handler = (mod as unknown as Record<string, RouteHandler>)[method]!;
  const path = route === 'personal' ? PERSONAL_PATH : WORKSPACE_PATH;
  const params: Record<string, string> =
    route === 'personal'
      ? { taskId: TASK_ID }
      : { taskId: TASK_ID, wsId: WS_ID };
  return handler(request(method, path, options), {
    params: Promise.resolve(params),
  });
}

describe('task schedule routes on the real request client', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', PUBLISHABLE_KEY);
    vi.stubEnv('SUPABASE_SECRET_KEY', SECRET_KEY);
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
    resetRecentIpClears();
    mocks.cookieClients = 0;
    mocks.reads = [];
    mocks.scheduleClientKinds = [];
    mocks.scheduleTask.mockReset();
    mocks.scheduleTask.mockResolvedValue({
      events: [],
      message: 'scheduled',
      success: true,
      totalScheduledMinutes: 120,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(['tasks', 'calendar'] as const)(
    'GET works with a %s-audience app-session bearer and a cookie',
    async (audience) => {
      const bearer = appSessionBearer(audience);

      const personal = await call('GET', 'personal', { bearer });
      const workspace = await call('GET', 'workspace', { bearer });

      expect(personal.status).toBe(200);
      expect(workspace.status).toBe(200);
      expect(mocks.cookieClients).toBe(0);
    }
  );

  it.each(['tasks', 'calendar'] as const)(
    'PATCH works with a %s-audience app-session bearer and a cookie',
    async (audience) => {
      const response = await call('PATCH', 'personal', {
        bearer: appSessionBearer(audience),
        body: { total_duration: 2 },
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, task_ws_id: WS_ID });
      expect(mocks.cookieClients).toBe(0);
    }
  );

  it.each([
    ['workspace', 'tasks'],
    ['workspace', 'calendar'],
    ['personal', 'tasks'],
    ['personal', 'calendar'],
  ] as const)(
    '%s POST refuses a %s-audience app-session bearer sent with a cookie',
    async (route, audience) => {
      const response = await call('POST', route, {
        bearer: appSessionBearer(audience),
      });

      expect([403, 404]).toContain(response.status);
      expect(mocks.scheduleTask).not.toHaveBeenCalled();
      // The bearer makes createClient isolate the request: the Supabase
      // cookie is never read, and the handler's own client is anonymous.
      expect(mocks.cookieClients).toBe(0);
      expect(mocks.reads.some(({ kind }) => kind === 'anon')).toBe(true);
      expect(mocks.reads).not.toContainEqual({
        kind: 'service-role',
        table: 'workspace_members',
      });
    }
  );

  it.each(['workspace', 'personal'] as const)(
    '%s POST schedules on the cookie session without a bearer',
    async (route) => {
      const response = await call('POST', route);

      expect(response.status).toBe(200);
      expect(mocks.cookieClients).toBeGreaterThan(0);
      expect(mocks.scheduleClientKinds).toEqual(['cookie']);
    }
  );
});
