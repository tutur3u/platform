// @vitest-environment node
import {
  InternalApiError,
  withForwardedInternalApiAuth,
} from '@tuturuuu/internal-api';
import { createFunctionProxy } from '@tuturuuu/start-bridge/function-proxy';
import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { GUARD_REASON_HEADER } from '@tuturuuu/utils/guard-rejection';
import { NextRequest, NextResponse } from 'next/server';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const mocks = vi.hoisted(() => {
  const previousNodeEnv = process.env.NODE_ENV;
  // `api-proxy-guard` snapshots `NODE_ENV !== 'production'` at import time.
  (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
  return {
    previousNodeEnv,
    createAdminClient: vi.fn(),
    enforceRequiredMfaRequest: vi.fn(),
    getPermissions: vi.fn(),
    isIPBlockedEdge: vi.fn(),
    mountedTasksAuth: vi.fn(),
    normalizeWorkspaceId: vi.fn(),
    readEdgeAbuseProtectionControls: vi.fn(),
    resolveAuthenticatedSessionUser: vi.fn(),
    resolveMountedTasksSession: vi.fn(),
    updateSession: vi.fn(),
    verifyWorkspaceMembershipType: vi.fn(),
  };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: unknown[]) => mocks.createAdminClient(...args),
}));

// The provider session behind the mounted server-function proxy. A test that
// needs a signed-in shared session sets it; otherwise the real reader runs.
vi.mock('@tuturuuu/supabase/next/proxy', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@tuturuuu/supabase/next/proxy')>();
  return {
    ...actual,
    updateSession: (...args: Parameters<typeof actual.updateSession>) =>
      mocks.updateSession.getMockImplementation()
        ? mocks.updateSession(...args)
        : actual.updateSession(...args),
  };
});

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: (...args: unknown[]) => mocks.getPermissions(...args),
  normalizeWorkspaceId: (...args: unknown[]) =>
    mocks.normalizeWorkspaceId(...args),
  verifyWorkspaceMembershipType: (...args: unknown[]) =>
    mocks.verifyWorkspaceMembershipType(...args),
}));

vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: (...args: unknown[]) =>
    mocks.resolveAuthenticatedSessionUser(...args),
}));

vi.mock('@/lib/mounted-auth', () => ({
  isMountedTasks: (req: NextRequest) =>
    req.nextUrl.origin === 'https://tuturuuu.com' &&
    req.nextUrl.basePath === '/tasks',
  mountedTasksAuth: (...args: unknown[]) => mocks.mountedTasksAuth(...args),
  resolveMountedTasksSession: (...args: unknown[]) =>
    mocks.resolveMountedTasksSession(...args),
}));

vi.mock('@tuturuuu/utils/abuse-protection/edge', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@tuturuuu/utils/abuse-protection/edge')
    >();
  return {
    ...actual,
    isIPBlockedEdge: (...args: unknown[]) => mocks.isIPBlockedEdge(...args),
    readEdgeAbuseProtectionControls: (...args: unknown[]) =>
      mocks.readEdgeAbuseProtectionControls(...args),
  };
});

// The guard runs the account-assurance check before the IP block. The wrapper
// delegates to the real implementation unless a test replaces it, so only the
// test that isolates the IP-block layer bypasses assurance.
vi.mock('@tuturuuu/utils/required-mfa-runtime', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@tuturuuu/utils/required-mfa-runtime')
    >();
  return {
    ...actual,
    enforceRequiredMfaRequest: (...args: unknown[]) =>
      mocks.enforceRequiredMfaRequest(...args),
  };
});

vi.mock('next-intl/server', () => ({
  getTranslations: vi.fn(async ({ locale }: { locale?: string } = {}) => {
    const map: Record<string, string> =
      locale === 'vi'
        ? {
            'ws-tasks.default_board_name': 'Công việc',
            'ws-tasks.default_list_todo': 'Cần làm',
            'ws-tasks.default_list_in_progress': 'Đang thực hiện',
            'ws-tasks.default_list_done': 'Hoàn thành',
            'ws-tasks.default_list_closed': 'Đã đóng',
          }
        : {
            'ws-tasks.default_board_name': 'Tasks',
            'ws-tasks.default_list_todo': 'To Do',
            'ws-tasks.default_list_in_progress': 'In Progress',
            'ws-tasks.default_list_done': 'Done',
            'ws-tasks.default_list_closed': 'Closed',
          };
    return (key: string) => map[key] ?? key;
  }),
}));

import { proxy } from '@/proxy';
import { tasksAppBaseResolver } from '@/runtime/app-base';
import {
  type BoardRecord,
  createInMemoryAdminDb,
  createRecordingAdmin,
} from './entry-board-security-contract.fixtures';
import { entryTaskBoardId } from './entry-task-board';
import { PAGE_LOAD_HEADER } from './loaded-ahead';
import {
  provisionAuthorizedEntryBoard,
  renameAuthorizedBoardDefaultLists,
} from './provision-entry-board.server';
import { resolveTaskBoardEntrypoint } from './task-board-entrypoint';

const TEAM_WS_ID = '22222222-2222-4222-8222-222222222222';
const USER = { id: '11111111-1111-4111-8111-000000000001' };
const SESSION_COOKIE =
  'sb-nzamlzqfdwaaxdefwraj-auth-token=base64-eyJhY2Nlc3NfdG9rZW4iOiJmaXh0dXJlIn0';
// The account-assurance layer only recognises a browser session cookie whose
// storage key derives from NEXT_PUBLIC_SUPABASE_URL. Pinning the URL keeps the
// proxy path identical whether the runner exports a Supabase URL or not.
const SUPABASE_FIXTURE_URL = 'https://nzamlzqfdwaaxdefwraj.supabase.co';
// The only admin-client operation the assurance layer may perform while it
// verifies a session credential. Any other call or property access on the
// client, including every table, rpc, storage or auth.admin use, fails (d0).
const ASSURANCE_CREDENTIAL_READ = 'auth.getUser';
const FORBIDDEN_ADMIN_OPERATION =
  /^(from|rpc|storage|schema|functions|auth\.admin)(\.|$)/;

function createZeroBoardFetch(
  boards: BoardRecord[],
  runProxy = false
): typeof fetch {
  return async (input, init) => {
    const request =
      input instanceof Request
        ? new Request(input, init)
        : new Request(typeof input === 'string' ? input : input.href, init);
    const url = new URL(request.url);

    if (
      url.origin === 'https://tuturuuu.com' &&
      url.pathname ===
        `/api/v1/workspaces/${TEAM_WS_ID}/users/configs/TASK_DEFAULT_BOARD_ID`
    ) {
      return Response.json({ value: null });
    }

    if (
      url.origin === 'https://tuturuuu.com' &&
      url.pathname === `/tasks/api/v1/workspaces/${TEAM_WS_ID}/task-boards` &&
      request.method === 'GET'
    ) {
      if (runProxy) {
        const proxyReq = new NextRequest(request.url, {
          method: request.method,
          headers: request.headers,
          nextConfig: { basePath: '/tasks' },
        });
        const proxyRes = await proxy(proxyReq);
        if (proxyRes.status >= 400) return proxyRes;
      }
      return Response.json({ boards, count: boards.length });
    }

    return new Response(`Unexpected ${request.method} ${url.href}`, {
      status: 404,
    });
  };
}

describe('entry board security contracts', () => {
  let db: ReturnType<typeof createInMemoryAdminDb>;

  beforeEach(async () => {
    vi.clearAllMocks();
    const realMfa = await vi.importActual<
      typeof import('@tuturuuu/utils/required-mfa-runtime')
    >('@tuturuuu/utils/required-mfa-runtime');
    mocks.enforceRequiredMfaRequest.mockReset();
    mocks.enforceRequiredMfaRequest.mockImplementation(
      realMfa.enforceRequiredMfaRequest
    );
    mocks.updateSession.mockReset();
    vi.stubEnv('NODE_ENV', 'production');
    // Every variable the session-cookie lookup and the guard backends read is
    // pinned, so the result does not depend on the runner's environment.
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_FIXTURE_URL);
    vi.stubEnv('SUPABASE_SERVER_URL', SUPABASE_FIXTURE_URL);
    vi.stubEnv('SUPABASE_URL', SUPABASE_FIXTURE_URL);
    vi.stubEnv('TUTURUUU_LOCAL_E2E_AUTH_BYPASS', '');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    vi.stubEnv('NEXT_PUBLIC_WEB_APP_URL', 'https://tuturuuu.com');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://tasks.tuturuuu.com');
    expect(
      tasksAppBaseResolver.owns?.(
        `/api/v1/workspaces/${TEAM_WS_ID}/task-boards`
      )
    ).toBe(true);

    db = createInMemoryAdminDb();
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      authError: null,
      supabase: { tag: 'user-client' },
      user: USER,
    });
    mocks.normalizeWorkspaceId.mockResolvedValue(TEAM_WS_ID);
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (perm: string) => perm === 'manage_projects',
    });
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      ok: true,
      error: null,
    });
    mocks.createAdminClient.mockResolvedValue(db.client);
    mocks.mountedTasksAuth.mockResolvedValue(NextResponse.next());
    mocks.resolveMountedTasksSession.mockResolvedValue({
      ok: true,
      response: NextResponse.next(),
    });
    mocks.isIPBlockedEdge.mockResolvedValue(null);
    mocks.readEdgeAbuseProtectionControls.mockResolvedValue({
      ipBlockingEnabled: true,
      rateLimitsEnabled: false,
    });
  });

  afterEach(() => {
    mocks.enforceRequiredMfaRequest.mockReset();
    vi.unstubAllEnvs();
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
  });

  afterAll(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV =
      mocks.previousNodeEnv;
  });

  it('(a) derives the entry board name from i18n only, ignoring request query and headers', async () => {
    for (const [locale, expectedName] of [
      ['en', 'Tasks'],
      ['vi', 'Công việc'],
    ] as const) {
      db = createInMemoryAdminDb();
      mocks.createAdminClient.mockResolvedValue(db.client);
      const hostileHeaders = new Headers({
        cookie: SESSION_COOKIE,
        'x-board-name': 'Injected Header Name',
        'x-forwarded-host': 'evil.invalid',
        origin: 'https://evil.invalid',
      });
      const hostileRequest = new Request(
        `https://tuturuuu.com/tasks/${TEAM_WS_ID}/tasks?name=Injected&boardName=Evil&title=Hack`,
        { headers: hostileHeaders }
      );

      const boardId = await withBridgeRequest(
        { request: hostileRequest, appBase: '/tasks' },
        () =>
          resolveTaskBoardEntrypoint(
            TEAM_WS_ID,
            withForwardedInternalApiAuth(hostileHeaders, {
              fetch: createZeroBoardFetch(db.boards),
            }),
            { locale, requestHeaders: hostileHeaders }
          )
      );

      expect(boardId).toBe(entryTaskBoardId(TEAM_WS_ID));
      expect(db.boards).toHaveLength(1);
      expect(db.boards[0]?.name).toBe(expectedName);
    }
  });

  it('(b) refuses non-members, members without manage_projects, and lookup errors with zero writes', async () => {
    const headers = new Headers({ cookie: SESSION_COOKIE });
    const incomingRequest = new Request(
      `https://tuturuuu.com/tasks/${TEAM_WS_ID}/tasks`,
      { headers }
    );

    const cases = [
      {
        label: 'non-member',
        setup: () =>
          mocks.verifyWorkspaceMembershipType.mockResolvedValue({
            ok: false,
            error: null,
          }),
        expectedStatus: 403,
      },
      {
        label: 'member without manage_projects',
        setup: () =>
          mocks.getPermissions.mockResolvedValue({
            containsPermission: () => false,
          }),
        expectedStatus: 403,
      },
      {
        label: 'membership lookup error',
        setup: () =>
          mocks.verifyWorkspaceMembershipType.mockResolvedValue({
            ok: false,
            error: 'membership_lookup_failed',
          }),
        expectedStatus: 500,
      },
    ] as const;

    for (const testCase of cases) {
      vi.clearAllMocks();
      db = createInMemoryAdminDb();
      mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
        authError: null,
        supabase: { tag: 'user-client' },
        user: USER,
      });
      mocks.normalizeWorkspaceId.mockResolvedValue(TEAM_WS_ID);
      mocks.getPermissions.mockResolvedValue({
        containsPermission: (perm: string) => perm === 'manage_projects',
      });
      mocks.verifyWorkspaceMembershipType.mockResolvedValue({
        ok: true,
        error: null,
      });
      mocks.createAdminClient.mockResolvedValue(db.client);
      testCase.setup();

      await expect(
        withBridgeRequest({ request: incomingRequest, appBase: '/tasks' }, () =>
          resolveTaskBoardEntrypoint(
            TEAM_WS_ID,
            withForwardedInternalApiAuth(headers, {
              fetch: createZeroBoardFetch(db.boards),
            }),
            { locale: 'en', requestHeaders: headers }
          )
        )
      ).rejects.toMatchObject({
        name: 'InternalApiError',
        status: testCase.expectedStatus,
      });

      await expect(
        renameAuthorizedBoardDefaultLists(
          TEAM_WS_ID,
          entryTaskBoardId(TEAM_WS_ID),
          { 'To Do': 'Cần làm' },
          headers
        )
      ).rejects.toMatchObject({
        name: 'InternalApiError',
        status: testCase.expectedStatus,
      });

      expect(mocks.createAdminClient, testCase.label).not.toHaveBeenCalled();
      expect(db.boards, testCase.label).toHaveLength(0);
      expect(db.getBoardUpsertCalls(), testCase.label).toBe(0);
      expect(db.getListUpdateCalls(), testCase.label).toBe(0);
    }
  });

  it('makes no board for a page nobody has seen, also when every board is archived or deleted', async () => {
    const open = (extra?: Record<string, string>) => {
      const headers = new Headers({ cookie: SESSION_COOKIE, ...extra });
      const active = db.boards.filter((b) => !b.archived_at && !b.deleted_at);
      const request = new Request(
        `https://tuturuuu.com/tasks/${TEAM_WS_ID}/boards`,
        { headers }
      );
      return withBridgeRequest({ request, appBase: '/tasks' }, () =>
        resolveTaskBoardEntrypoint(
          TEAM_WS_ID,
          withForwardedInternalApiAuth(headers, {
            fetch: createZeroBoardFetch(active),
          }),
          { locale: 'en', requestHeaders: headers }
        )
      );
    };
    const ahead = { [PAGE_LOAD_HEADER]: 'ahead' };

    const first = await open();
    db.boards[0]!.archived_at = '2026-12-01T00:00:00Z';
    const second = await open();
    expect(second).not.toBe(first);

    // An active board opens either way.
    await expect(open(ahead)).resolves.toBe(second);

    db.boards[1]!.deleted_at = '2026-12-02T00:00:00Z';
    const writes = [db.getBoardUpsertCalls(), db.getListUpdateCalls()];
    await expect(open(ahead)).resolves.toBeNull();
    expect(db.boards).toHaveLength(2);
    expect([db.getBoardUpsertCalls(), db.getListUpdateCalls()]).toEqual(writes);

    // Once the person sees it, the page loads again without the header.
    await expect(open()).resolves.toBeTruthy();
    expect(db.boards).toHaveLength(3);
  });

  it('(c) yields exactly one board across concurrent server-side provisioning requests', async () => {
    const headers = new Headers({ cookie: SESSION_COOKIE });
    const incomingRequest = new Request(
      `https://tuturuuu.com/tasks/${TEAM_WS_ID}/boards`,
      { headers }
    );

    const results = await Promise.all(
      (['en', 'vi', 'en', 'vi', 'en'] as const).map((locale) =>
        withBridgeRequest({ request: incomingRequest, appBase: '/tasks' }, () =>
          resolveTaskBoardEntrypoint(
            TEAM_WS_ID,
            withForwardedInternalApiAuth(headers, {
              fetch: createZeroBoardFetch(db.boards),
            }),
            { locale, requestHeaders: headers }
          )
        )
      )
    );

    const expectedId = entryTaskBoardId(TEAM_WS_ID);
    expect(results).toEqual([
      expectedId,
      expectedId,
      expectedId,
      expectedId,
      expectedId,
    ]);
    expect(db.boards).toHaveLength(1);
    expect(db.boards[0]?.id).toBe(expectedId);
    // Only the single winner with created=true localizes the 4 default lists.
    expect(db.getListUpdateCalls()).toBe(4);

    // Direct concurrent calls to provisionAuthorizedEntryBoard also converge on 1 row.
    db = createInMemoryAdminDb();
    mocks.createAdminClient.mockResolvedValue(db.client);
    const direct = await Promise.all(
      Array.from({ length: 4 }, () =>
        provisionAuthorizedEntryBoard(TEAM_WS_ID, 'Tasks', headers)
      )
    );
    expect(db.boards).toHaveLength(1);
    expect(direct.filter((r) => r.created)).toHaveLength(1);
    expect(direct.filter((r) => !r.created)).toHaveLength(3);
    expect(new Set(direct.map((r) => r.board.id))).toEqual(
      new Set([expectedId])
    );
  });

  it('(d0) fails closed with 503 and writes nothing when account assurance is unavailable on the entry route', async () => {
    const assuranceAdmin = createRecordingAdmin();
    mocks.createAdminClient.mockResolvedValue(assuranceAdmin.client);
    const expectOnlyCredentialReads = (count: number) => {
      expect(assuranceAdmin.operations).toEqual(
        Array.from({ length: count }, () => ASSURANCE_CREDENTIAL_READ)
      );
      expect(
        assuranceAdmin.operations.filter((operation) =>
          FORBIDDEN_ADMIN_OPERATION.test(operation)
        )
      ).toEqual([]);
      expect(
        [...new Set(assuranceAdmin.accesses)].filter(
          (access) => access !== 'auth' && access !== ASSURANCE_CREDENTIAL_READ
        )
      ).toEqual([]);
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const blockedHeaders = new Headers({
      cookie: SESSION_COOKIE,
      'cf-connecting-ip': '203.0.113.42',
    });
    const entryRequest = new Request(
      `https://tuturuuu.com/tasks/${TEAM_WS_ID}/tasks`,
      { headers: blockedHeaders }
    );

    try {
      // 1. Document entry GET: the real assurance layer cannot verify the
      //    session credential and rejects before provisioning.
      const rejection = await withBridgeRequest(
        { request: entryRequest, appBase: '/tasks' },
        () =>
          resolveTaskBoardEntrypoint(
            TEAM_WS_ID,
            withForwardedInternalApiAuth(blockedHeaders, {
              fetch: createZeroBoardFetch(db.boards, true),
            }),
            { locale: 'en', requestHeaders: blockedHeaders }
          )
      ).catch((err: unknown) => err);

      expect(rejection).toBeInstanceOf(InternalApiError);
      expect((rejection as InternalApiError).status).toBe(503);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('"reason":"auth-assurance-unavailable"')
      );
      // The assurance layer reads through the admin client itself, so the raw
      // createAdminClient spy cannot tell a credential read from a write; the
      // recording client allows exactly one credential read per request path.
      expectOnlyCredentialReads(1);

      // 2. Start server-function navigation is refused the same way: the
      //    provider accepts the shared session, and the same assurance layer
      //    then cannot verify the credential.
      mocks.updateSession.mockResolvedValue({
        res: NextResponse.next(),
        claims: {
          sub: USER.id,
          aal: 'aal1',
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
      });
      const functionProxy = createFunctionProxy({ targetApp: 'tasks' });
      const serverFnRequest = new NextRequest(
        'https://tuturuuu.com/tasks/_serverFn?payload=entry',
        {
          method: 'GET',
          headers: blockedHeaders,
          nextConfig: { basePath: '/tasks' },
        }
      );
      const fnRes = await withBridgeRequest(
        { request: serverFnRequest, appBase: '/tasks' },
        () => functionProxy(serverFnRequest)
      );
      expect(fnRes.status).toBe(503);
      expect(fnRes.headers.get(GUARD_REASON_HEADER)).toBe(
        'auth-assurance-unavailable'
      );
      expectOnlyCredentialReads(2);
    } finally {
      warn.mockRestore();
    }

    expect(mocks.enforceRequiredMfaRequest).toHaveBeenCalled();
    expect(mocks.isIPBlockedEdge).not.toHaveBeenCalled();
  });

  it('(d) blocks entry page GET and Start server-fn navigation when the proxy IP block / abuse guard rejects', async () => {
    // Account assurance runs before the IP block; resolve it as allowed so this
    // test exercises the IP-block layer, then assert the seam was reached.
    mocks.enforceRequiredMfaRequest.mockResolvedValue(null);
    mocks.isIPBlockedEdge.mockResolvedValue({
      id: 'ip-block-1',
      blockLevel: 2,
      reason: 'manual',
      blockedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });

    const blockedHeaders = new Headers({
      cookie: SESSION_COOKIE,
      'cf-connecting-ip': '203.0.113.42',
    });
    const entryRequest = new Request(
      `https://tuturuuu.com/tasks/${TEAM_WS_ID}/tasks`,
      { headers: blockedHeaders }
    );

    // 1. Document entry GET reads /tasks/api/v1/workspaces/<wsId>/task-boards
    //    through proxy -> real guardApiProxyRequest; IP block stops it with
    //    429 before any entry board write occurs.
    const rejection = await withBridgeRequest(
      { request: entryRequest, appBase: '/tasks' },
      () =>
        resolveTaskBoardEntrypoint(
          TEAM_WS_ID,
          withForwardedInternalApiAuth(blockedHeaders, {
            fetch: createZeroBoardFetch(db.boards, true),
          }),
          { locale: 'en', requestHeaders: blockedHeaders }
        )
    ).catch((err: unknown) => err);

    expect(rejection).toBeInstanceOf(InternalApiError);
    expect((rejection as InternalApiError).status).toBe(429);
    expect(mocks.enforceRequiredMfaRequest).toHaveBeenCalled();
    expect(mocks.isIPBlockedEdge).toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(db.boards).toHaveLength(0);

    // 2. Client navigation via Start server function (/_serverFn) also runs
    //    through createFunctionProxy -> real guardApiProxyRequest and is
    //    blocked; a signed-out call from the address reaches the guard directly.
    const functionProxy = createFunctionProxy({ targetApp: 'tasks' });
    const serverFnRequest = new NextRequest(
      'https://tuturuuu.com/tasks/_serverFn?payload=entry',
      {
        method: 'GET',
        headers: { 'cf-connecting-ip': '203.0.113.42' },
        nextConfig: { basePath: '/tasks' },
      }
    );
    const fnRes = await withBridgeRequest(
      { request: serverFnRequest, appBase: '/tasks' },
      () => functionProxy(serverFnRequest)
    );
    expect(fnRes.status).toBe(429);
    expect(fnRes.headers.get('X-Proxy-Block-Reason')).toBe(
      'ip-already-blocked'
    );
    expect(fnRes.headers.get('X-RateLimit-Policy')).toBe('proxy-ip-block');

    // 3. Direct document page GET through proxy still enforces mounted auth
    //    and short-circuits on >= 400 refusals before rendering any page.
    mocks.mountedTasksAuth.mockResolvedValueOnce(
      new NextResponse('Forbidden', { status: 403 })
    );
    const pageProxyRes = await proxy(
      new NextRequest(`https://tuturuuu.com/tasks/${TEAM_WS_ID}/tasks`, {
        method: 'GET',
        headers: blockedHeaders,
        nextConfig: { basePath: '/tasks' },
      })
    );
    expect(pageProxyRes.status).toBe(403);
  });
});
