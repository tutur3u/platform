import { createAppSessionToken } from '@tuturuuu/auth/app-session';
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A ttr_app_ token in the web app-session cookie beside a Supabase cookie for
// a different user. Drives the real withSessionAuth, app-session verification
// and @tuturuuu/supabase createClient. Stubbed: the @supabase/ssr
// constructors, the request-scope `next/headers` store, the adaptive abuse
// step-up (it challenges every mutation from an unseen client) and the
// scheduler. Each stub client answers like RLS would for its credential: anon
// sees no rows, a session sees its own.

const WS_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PERSONAL_WS_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TASK_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN_USER_ID = '33333333-3333-4333-8333-333333333333';
const COOKIE_USER_ID = '44444444-4444-4444-8444-444444444444';
const PUBLISHABLE_KEY = 'sb_publishable_test';
const SECRET_KEY = 'sb_secret_test';
const SUPABASE_COOKIE = 'sb-127-auth-token=cookie-session';

type Kind = 'anon' | 'cookie' | 'service-role' | 'user-bearer';

const mocks = vi.hoisted(() => ({
  cookieClients: 0,
  reads: [] as Array<{ kind: string; table: string }>,
  scheduleClientKinds: [] as string[],
  scheduleTask: vi.fn(),
  // Simulates the request client missing a credential source that the
  // resolver reads, so the withSessionAuth pairing check is what refuses.
  simulateClientListDrift: false,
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
        data: { user: kind === 'cookie' ? { id: COOKIE_USER_ID } : null },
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
vi.mock(
  '../../../../../../packages/supabase/src/app-session-credentials',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../../../../../packages/supabase/src/app-session-credentials')
      >();
    return {
      ...actual,
      requestCarriesAppSessionCredential: (
        request: Parameters<typeof actual.requestCarriesAppSessionCredential>[0]
      ) =>
        mocks.simulateClientListDrift
          ? false
          : actual.requestCarriesAppSessionCredential(request),
    };
  }
);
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
vi.mock('@/lib/calendar/task-scheduler', () => ({
  scheduleTask: (supabase: { kind: string }, ...rest: unknown[]) => {
    mocks.scheduleClientKinds.push(supabase.kind);
    return mocks.scheduleTask(supabase, ...rest);
  },
}));

type RouteHandler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>;

const PERSONAL_PATH = `/api/v1/users/me/tasks/${TASK_ID}/schedule`;
const WORKSPACE_PATH = `/api/v1/workspaces/${WS_ID}/tasks/${TASK_ID}/schedule`;

function webCookieToken(targetApp: 'platform' | 'calendar' | 'tasks') {
  return createAppSessionToken({
    email: 'token-user@example.com',
    scopes: ['internal-app:session'],
    targetApp,
    userId: TOKEN_USER_ID,
  }).token;
}

async function call(
  method: 'GET' | 'POST',
  route: 'personal' | 'workspace',
  token: string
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
  const request = new Request(`https://tasks.example.com${path}`, {
    headers: new Headers({
      cookie: `tuturuuu_web_app_session=${token}; ${SUPABASE_COOKIE}`,
    }),
    method,
  }) as unknown as NextRequest;

  return handler(request, { params: Promise.resolve(params) });
}

describe('schedule routes with a web app-session cookie for another user', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', PUBLISHABLE_KEY);
    vi.stubEnv('SUPABASE_SECRET_KEY', SECRET_KEY);
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
    mocks.cookieClients = 0;
    mocks.reads = [];
    mocks.scheduleClientKinds = [];
    mocks.simulateClientListDrift = false;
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

  it.each([
    ['POST', 'workspace'],
    ['POST', 'personal'],
    ['GET', 'personal'],
  ] as const)(
    '%s %s runs the token user on the isolated client, never the cookie session',
    async (method, route) => {
      const response = await call(method, route, webCookieToken('platform'));

      expect([403, 404]).toContain(response.status);
      expect(mocks.scheduleTask).not.toHaveBeenCalled();
      expect(mocks.cookieClients).toBe(0);
      expect(mocks.reads.some(({ kind }) => kind === 'anon')).toBe(true);
      expect(mocks.reads.some(({ kind }) => kind === 'cookie')).toBe(false);
    }
  );

  it.each([
    ['POST', 'workspace'],
    ['POST', 'personal'],
    ['GET', 'personal'],
  ] as const)(
    '%s %s answers 401 without the handler when the client list drifts',
    async (method, route) => {
      mocks.simulateClientListDrift = true;

      const response = await call(method, route, webCookieToken('platform'));

      expect(response.status).toBe(401);
      expect(mocks.cookieClients).toBe(1);
      expect(mocks.scheduleTask).not.toHaveBeenCalled();
      expect(mocks.reads).toEqual([]);
    }
  );
});
