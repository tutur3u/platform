// @vitest-environment node
import {
  InternalApiError,
  withForwardedInternalApiAuth,
} from '@tuturuuu/internal-api';
import { createFunctionProxy } from '@tuturuuu/start-bridge/function-proxy';
import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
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
    getPermissions: vi.fn(),
    isIPBlockedEdge: vi.fn(),
    mountedTasksAuth: vi.fn(),
    normalizeWorkspaceId: vi.fn(),
    readEdgeAbuseProtectionControls: vi.fn(),
    resolveAuthenticatedSessionUser: vi.fn(),
    resolveMountedTasksSession: vi.fn(),
    verifyWorkspaceMembershipType: vi.fn(),
  };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: (...args: unknown[]) => mocks.createAdminClient(...args),
}));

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
import { entryTaskBoardId } from './entry-task-board';
import {
  provisionAuthorizedEntryBoard,
  renameAuthorizedBoardDefaultLists,
} from './provision-entry-board.server';
import { resolveTaskBoardEntrypoint } from './task-board-entrypoint';

const TEAM_WS_ID = '22222222-2222-4222-8222-222222222222';
const USER = { id: '11111111-1111-4111-8111-000000000001' };
const SESSION_COOKIE =
  'sb-nzamlzqfdwaaxdefwraj-auth-token=base64-eyJhY2Nlc3NfdG9rZW4iOiJmaXh0dXJlIn0';

interface BoardRecord {
  id: string;
  ws_id: string;
  name: string;
  icon: string | null;
  creator_id: string | null;
  archived_at: string | null;
  deleted_at: string | null;
}

function createInMemoryAdminDb() {
  const boards: BoardRecord[] = [];
  const lists: Array<{
    id: string;
    board_id: string;
    name: string;
    deleted: boolean;
  }> = [];
  let boardUpsertCalls = 0;
  let listUpdateCalls = 0;

  const client = {
    from(table: string) {
      if (table === 'workspace_boards') {
        return {
          upsert(
            row: Partial<BoardRecord> & { id: string; ws_id: string },
            options?: { onConflict?: string; ignoreDuplicates?: boolean }
          ) {
            boardUpsertCalls += 1;
            return {
              select: async () => {
                // Yield a microtask so concurrent callers genuinely interleave.
                await Promise.resolve();
                const exists = boards.find((b) => b.id === row.id);
                if (exists && options?.ignoreDuplicates) {
                  return { data: [], error: null };
                }
                const created: BoardRecord = {
                  id: row.id,
                  ws_id: row.ws_id,
                  name: row.name ?? 'Untitled Board',
                  icon: row.icon ?? null,
                  creator_id: row.creator_id ?? null,
                  archived_at: null,
                  deleted_at: null,
                };
                boards.push(created);
                lists.push(
                  {
                    id: `${created.id}-1`,
                    board_id: created.id,
                    name: 'To Do',
                    deleted: false,
                  },
                  {
                    id: `${created.id}-2`,
                    board_id: created.id,
                    name: 'In Progress',
                    deleted: false,
                  },
                  {
                    id: `${created.id}-3`,
                    board_id: created.id,
                    name: 'Done',
                    deleted: false,
                  },
                  {
                    id: `${created.id}-4`,
                    board_id: created.id,
                    name: 'Closed',
                    deleted: false,
                  }
                );
                return { data: [created], error: null };
              },
            };
          },
          select() {
            const filters: Record<string, string> = {};
            const chain = {
              eq(col: string, val: string) {
                filters[col] = val;
                return chain;
              },
              maybeSingle: async () => {
                const match =
                  boards.find(
                    (b) =>
                      (!filters.id || b.id === filters.id) &&
                      (!filters.ws_id || b.ws_id === filters.ws_id)
                  ) ?? null;
                return { data: match, error: null };
              },
            };
            return chain;
          },
        };
      }
      if (table === 'task_lists') {
        return {
          select() {
            const filters: Record<string, unknown> = {};
            const chain = {
              eq(col: string, val: unknown) {
                filters[col] = val;
                if (col === 'deleted') {
                  return Promise.resolve({
                    data: lists.filter(
                      (l) =>
                        l.board_id === filters.board_id &&
                        l.deleted === filters.deleted
                    ),
                    error: null,
                  });
                }
                return chain;
              },
            };
            return chain;
          },
          update(payload: { name: string }) {
            listUpdateCalls += 1;
            return {
              eq(_col1: string, id: string) {
                return {
                  eq: async (_col2: string, boardId: string) => {
                    const target = lists.find(
                      (l) => l.id === id && l.board_id === boardId
                    );
                    if (target) target.name = payload.name;
                    return { error: null };
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  return {
    boards,
    lists,
    client,
    getBoardUpsertCalls: () => boardUpsertCalls,
    getListUpdateCalls: () => listUpdateCalls,
  };
}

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

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NODE_ENV', 'production');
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

  it('(d) blocks entry page GET and Start server-fn navigation when the proxy IP block / abuse guard rejects', async () => {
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
    expect(mocks.isIPBlockedEdge).toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(db.boards).toHaveLength(0);

    // 2. Client navigation via Start server function (/_serverFn) also runs
    //    through createFunctionProxy -> real guardApiProxyRequest and is blocked.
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
