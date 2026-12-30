import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireBoardAccessMock = vi.fn();
const getPermissionsMock = vi.fn();
const sessionSupabase = { from: vi.fn() };
const sessionUser = { id: 'user-1' };

vi.mock('@tuturuuu/auth/cli-session', () => ({
  CLI_APP_TARGET_APP: 'platform',
}));

vi.mock('@tuturuuu/auth/app-session', () => ({
  getAppSessionTokenFromRequest: () => null,
}));

vi.mock('@/lib/infrastructure/log-drain', () => ({
  serverLogger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    <T>(
      handler: (
        request: NextRequest,
        context: { supabase: typeof sessionSupabase; user: typeof sessionUser },
        params: T
      ) => Promise<Response> | Response
    ) =>
    async (
      request: NextRequest,
      routeContext?: { params?: Promise<T> | T }
    ) => {
      const params = routeContext?.params
        ? await Promise.resolve(routeContext.params)
        : ({} as T);
      return handler(
        request,
        { supabase: sessionSupabase, user: sessionUser },
        params
      );
    },
}));

vi.mock('@tuturuuu/utils/workspace-helper', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPermissions: (...args: Parameters<typeof getPermissionsMock>) =>
    getPermissionsMock(...args),
}));

vi.mock('./lists/access', () => ({
  requireBoardAccess: (...args: Parameters<typeof requireBoardAccessMock>) =>
    requireBoardAccessMock(...args),
}));

import { GET } from './route';

const BOARD_ID = '11111111-1111-1111-1111-111111111111';

function buildRequest() {
  return new NextRequest(
    'https://app.tuturuuu.com/api/v1/workspaces/ws-1/task-boards/board'
  );
}

function routeContext() {
  return { params: Promise.resolve({ wsId: 'ws-1', boardId: BOARD_ID }) };
}

function mockBoardAccess(maybeSingle: ReturnType<typeof vi.fn>) {
  const query = {
    abortSignal: vi.fn(() => query),
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle,
  };
  requireBoardAccessMock.mockResolvedValue({
    boardId: BOARD_ID,
    sbAdmin: { from: vi.fn(() => query) },
    access: { mode: 'member', permission: null },
  });
  return query;
}

describe('task board GET', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the board with its default_list_id when the column exists', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: BOARD_ID,
        ws_id: 'ws-1',
        name: 'Roadmap',
        default_list_id: 'list-2',
        default_done_list_id: 'done-list',
        default_closed_list_id: 'closed-list',
        task_lists: [{ id: 'list-1', position: 0, created_at: null }],
      },
      error: null,
    });
    mockBoardAccess(maybeSingle);

    const res = await GET(buildRequest(), routeContext());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.board.default_list_id).toBe('list-2');
    expect(body.board.default_done_list_id).toBe('done-list');
    expect(body.board.default_closed_list_id).toBe('closed-list');
    // Only the primary (with default list columns) select should run.
    expect(maybeSingle).toHaveBeenCalledTimes(1);
  });

  it('still loads the board when default list columns are not migrated yet (rollout-safe)', async () => {
    const maybeSingle = vi
      .fn()
      // Primary select referencing default_list_id fails: undefined_column.
      .mockResolvedValueOnce({
        data: null,
        error: {
          code: '42703',
          message: 'column workspace_boards.default_list_id does not exist',
        },
      })
      // Fallback select without the column succeeds.
      .mockResolvedValueOnce({
        data: {
          id: BOARD_ID,
          ws_id: 'ws-1',
          name: 'Roadmap',
          task_lists: [{ id: 'list-1', position: 0, created_at: null }],
        },
        error: null,
      });
    mockBoardAccess(maybeSingle);

    const res = await GET(buildRequest(), routeContext());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.board.default_list_id).toBeNull();
    expect(body.board.default_done_list_id).toBeNull();
    expect(body.board.default_closed_list_id).toBeNull();
    expect(body.board.name).toBe('Roadmap');
    expect(maybeSingle).toHaveBeenCalledTimes(2);
  });

  it('continues stripping missing optional board columns until the board loads', async () => {
    const maybeSingle = vi
      .fn()
      .mockResolvedValueOnce({
        data: null,
        error: {
          code: 'PGRST204',
          message:
            "Could not find the 'default_list_id' column of 'workspace_boards' in the schema cache",
        },
      })
      .mockResolvedValueOnce({
        data: null,
        error: {
          code: 'PGRST204',
          message:
            "Could not find the 'count_unestimated_issues' column of 'workspace_boards' in the schema cache",
        },
      })
      .mockResolvedValueOnce({
        data: {
          id: BOARD_ID,
          ws_id: 'ws-1',
          name: 'Roadmap',
          task_lists: [{ id: 'list-1', position: 0, created_at: null }],
        },
        error: null,
      });
    const query = mockBoardAccess(maybeSingle);

    const res = await GET(buildRequest(), routeContext());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.board.default_list_id).toBeNull();
    expect(body.board.count_unestimated_issues).toBe(false);
    expect(body.board.name).toBe('Roadmap');
    expect(maybeSingle).toHaveBeenCalledTimes(3);
    // The guest-share count runs alongside, so only the board selects count.
    const boardSelects = (query.select.mock.calls as unknown[][])
      .map((call) => call[0])
      .filter(
        (columns): columns is string =>
          typeof columns === 'string' && columns.includes('task_lists(')
      );
    expect(boardSelects).toHaveLength(3);
    expect(boardSelects[0]).toContain('default_list_id');
    expect(boardSelects[1]).not.toContain('default_list_id');
    expect(boardSelects[1]).toContain('count_unestimated_issues');
    expect(boardSelects[2]).not.toContain('count_unestimated_issues');
  });

  it('returns the authorized board without share metadata when the share count stalls', async () => {
    vi.useFakeTimers();
    try {
      let shareSignal: AbortSignal | undefined;
      const shareCount = {
        select: vi.fn(() => shareCount),
        eq: vi.fn(() => shareCount),
        abortSignal: vi.fn((signal: AbortSignal) => {
          shareSignal = signal;
          return new Promise<never>(() => {});
        }),
      };
      const boardQuery = {
        select: vi.fn(() => boardQuery),
        eq: vi.fn(() => boardQuery),
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            id: BOARD_ID,
            ws_id: 'ws-1',
            name: 'Roadmap',
            task_lists: [{ id: 'list-1', position: 0, created_at: null }],
          },
          error: null,
        }),
      };
      requireBoardAccessMock.mockResolvedValue({
        boardId: BOARD_ID,
        sbAdmin: {
          from: vi.fn((table: string) =>
            table === 'task_board_shares' ? shareCount : boardQuery
          ),
        },
        access: { mode: 'member', permission: 'edit' },
      });

      let response: Response | undefined;
      void GET(buildRequest(), routeContext()).then((value) => {
        response = value;
      });
      await vi.advanceTimersByTimeAsync(2_001);

      expect(response?.status).toBe(200);
      const body = await response?.json();
      expect(body.board.id).toBe(BOARD_ID);
      expect(body.board.task_lists).toHaveLength(1);
      expect(body.board).not.toHaveProperty('has_guest_access');
      expect(shareSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['the creator', 'user-1', false, 'member', '2026-12-01', true],
    ['manage_projects', 'user-2', true, 'member', '2026-12-01', true],
    ['another member', 'user-2', false, 'member', '2026-12-01', false],
    ['a guest', 'user-1', true, 'guest', '2026-12-01', false],
    ['a board in use', 'user-1', true, 'member', null, false],
  ])(
    'says who can delete a trashed board: %s',
    async (_name, creator_id, permitted, mode, deleted_at, expected) => {
      getPermissionsMock.mockResolvedValue({
        containsPermission: (id: string) =>
          permitted && id === 'manage_projects',
      });
      const query = mockBoardAccess(
        vi.fn().mockResolvedValue({
          data: { creator_id, deleted_at, id: BOARD_ID, task_lists: [] },
          error: null,
        })
      );
      requireBoardAccessMock.mockResolvedValue({
        access: { mode, permission: 'edit' },
        boardId: BOARD_ID,
        sbAdmin: { from: vi.fn(() => query) },
        wsId: 'ws-1',
      });

      const response = await GET(buildRequest(), routeContext());

      expect((await response.json()).board.can_delete_permanently).toBe(
        expected
      );
    }
  );

  it('returns 500 when the query fails for an unrelated reason', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '08006', message: 'connection failure' },
    });
    mockBoardAccess(maybeSingle);

    const res = await GET(buildRequest(), routeContext());

    expect(res.status).toBe(500);
    // Unrelated errors must not trigger the fallback retry.
    expect(maybeSingle).toHaveBeenCalledTimes(1);
  });
});
