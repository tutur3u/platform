import { createAppSessionToken } from '@tuturuuu/auth/app-session';
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A ttr_app_ token in the web app-session cookie beside a Supabase cookie for
// a different user. Drives the real withSessionAuth, app-session verification
// and @tuturuuu/supabase createClient. Stubbed: the @supabase/ssr
// constructors, the request-scope `next/headers` store and the adaptive abuse
// checks. Each stub client answers like RLS would for its credential: anon sees
// no rows, a session sees its own.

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

type RouteHandler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>;

const PERSONAL_PATH = `/api/v1/users/me/tasks/${TASK_ID}/schedule`;

function webCookieToken(targetApp: 'platform' | 'calendar' | 'tasks') {
  return createAppSessionToken({
    email: 'token-user@example.com',
    scopes: ['internal-app:session'],
    targetApp,
    userId: TOKEN_USER_ID,
  }).token;
}

async function getPersonalSchedule(token: string) {
  const { GET } =
    await import('@/app/api/v1/users/me/tasks/[taskId]/schedule/route');
  const request = new Request(`https://tasks.example.com${PERSONAL_PATH}`, {
    headers: new Headers({
      cookie: `tuturuuu_web_app_session=${token}; ${SUPABASE_COOKIE}`,
    }),
  }) as unknown as NextRequest;

  return (GET as unknown as RouteHandler)(request, {
    params: Promise.resolve({ taskId: TASK_ID }),
  });
}

describe('schedule route with a web app-session cookie for another user', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', PUBLISHABLE_KEY);
    vi.stubEnv('SUPABASE_SECRET_KEY', SECRET_KEY);
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
    mocks.cookieClients = 0;
    mocks.reads = [];
    mocks.simulateClientListDrift = false;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('runs the token user on the isolated client, never the cookie session', async () => {
    const response = await getPersonalSchedule(webCookieToken('platform'));

    expect([403, 404]).toContain(response.status);
    expect(mocks.cookieClients).toBe(0);
    expect(mocks.reads.some(({ kind }) => kind === 'anon')).toBe(true);
    expect(mocks.reads.some(({ kind }) => kind === 'cookie')).toBe(false);
  });

  it('answers 401 without the handler when the client list drifts', async () => {
    mocks.simulateClientListDrift = true;

    const response = await getPersonalSchedule(webCookieToken('platform'));

    expect(response.status).toBe(401);
    expect(mocks.cookieClients).toBe(1);
    expect(mocks.reads).toEqual([]);
  });
});
