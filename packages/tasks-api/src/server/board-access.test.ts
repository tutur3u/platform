import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getPermissionsMock = vi.fn();
const verifyWorkspaceMembershipTypeMock = vi.fn();

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: (...args: Parameters<typeof getPermissionsMock>) =>
    getPermissionsMock(...args),
  verifyWorkspaceMembershipType: (
    ...args: Parameters<typeof verifyWorkspaceMembershipTypeMock>
  ) => verifyWorkspaceMembershipTypeMock(...args),
}));

import {
  normalizeTaskBoardShareEmail,
  resolveTaskBoardAccess,
  strongestTaskBoardGuestPermission,
} from './board-access';

type QueryResult = {
  data: unknown;
  error: unknown;
};

function createQuery(result: QueryResult) {
  const query = {
    eq: vi.fn(() => query),
    in: vi.fn(() => query),
    is: vi.fn(() => query),
    maybeSingle: vi.fn(async () => result),
    order: vi.fn(() => query),
    select: vi.fn(() => query),
  };
  Object.defineProperty(query, 'then', {
    value: (
      resolve: (value: QueryResult) => unknown,
      reject?: (reason: unknown) => unknown
    ) => Promise.resolve(result).then(resolve, reject),
  });

  return query;
}

function createSupabaseMock(results: Record<string, QueryResult[]>) {
  return {
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: {
            user: {
              id,
              email: 'guest@example.com',
              email_confirmed_at: '2026-01-01',
            },
          },
          error: null,
        }),
      },
    },
    from: vi.fn((table: string) => {
      const result = results[table]?.shift() ?? { data: [], error: null };
      return createQuery(result);
    }),
  } as unknown as TypedSupabaseClient;
}

describe('task board direct share access', () => {
  const user = {
    aud: 'authenticated',
    email: 'Guest@Example.COM',
    id: '00000000-0000-4000-8000-000000000001',
  } as SupabaseUser;

  beforeEach(() => {
    vi.clearAllMocks();
    getPermissionsMock.mockResolvedValue({
      containsPermission: vi.fn().mockReturnValue(true),
    });
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: false });
  });

  it('normalizes share emails and chooses the strongest permission', () => {
    expect(normalizeTaskBoardShareEmail(' Guest@Example.COM ')).toBe(
      'guest@example.com'
    );
    expect(strongestTaskBoardGuestPermission(['view', 'edit'])).toBe('edit');
    expect(strongestTaskBoardGuestPermission([null, undefined])).toBeNull();
  });

  it('uses the request-scoped transport for the permission lookup', async () => {
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: true });
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        { data: { id: 'board-1', ws_id: 'workspace-1' }, error: null },
      ],
    });
    const readFetch = vi.fn<typeof fetch>();

    await resolveTaskBoardAccess({
      boardId: 'board-1',
      readFetch,
      sbAdmin,
      supabase: sbAdmin,
      user,
      wsId: 'workspace-1',
    });

    expect(getPermissionsMock).toHaveBeenCalledWith({
      wsId: 'workspace-1',
      user,
      adminFetch: readFetch,
    });
  });

  it('returns member edit access before checking direct shares', async () => {
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: true });
    const supabase = createSupabaseMock({});
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        {
          data: {
            id: '00000000-0000-4000-8000-000000000010',
            ws_id: '00000000-0000-4000-8000-000000000020',
          },
          error: null,
        },
      ],
    });

    const result = await resolveTaskBoardAccess({
      boardId: '00000000-0000-4000-8000-000000000010',
      sbAdmin,
      supabase,
      user,
      wsId: '00000000-0000-4000-8000-000000000020',
    });

    expect(result).toMatchObject({
      access: { mode: 'member', permission: 'edit' },
    });
    expect((sbAdmin as any).from).toHaveBeenCalledTimes(1);
  });

  it('excludes soft-deleted tasks while resolving their board context', async () => {
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: true });
    const taskQuery = createQuery({ data: null, error: null });
    const sbAdmin = {
      from: vi.fn(() => taskQuery),
    } as unknown as TypedSupabaseClient;

    const result = await resolveTaskBoardAccess({
      sbAdmin,
      supabase: createSupabaseMock({}),
      taskId: '00000000-0000-4000-8000-000000000011',
      user,
      wsId: '00000000-0000-4000-8000-000000000020',
    });

    expect(taskQuery.eq).toHaveBeenCalledWith(
      'id',
      '00000000-0000-4000-8000-000000000011'
    );
    expect(taskQuery.is).toHaveBeenCalledWith('deleted_at', null);
    expect(result).toMatchObject({
      error: expect.objectContaining({ status: 404 }),
    });
  });

  it('returns read access for a workspace member without manage_projects', async () => {
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: true });
    getPermissionsMock.mockResolvedValue({
      containsPermission: vi.fn().mockReturnValue(false),
    });
    const supabase = createSupabaseMock({});
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        {
          data: {
            id: '00000000-0000-4000-8000-000000000010',
            ws_id: '00000000-0000-4000-8000-000000000020',
          },
          error: null,
        },
      ],
    });

    const result = await resolveTaskBoardAccess({
      boardId: '00000000-0000-4000-8000-000000000010',
      sbAdmin,
      supabase,
      user,
      wsId: '00000000-0000-4000-8000-000000000020',
    });

    expect(result).toMatchObject({
      access: { mode: 'member', permission: 'view' },
      boardId: '00000000-0000-4000-8000-000000000010',
    });
    expect((sbAdmin as any).from).toHaveBeenCalledTimes(1);
  });

  it('rejects a workspace member without manage_projects when edit is required and no direct share exists', async () => {
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: true });
    getPermissionsMock.mockResolvedValue({
      containsPermission: vi.fn().mockReturnValue(false),
    });
    const supabase = createSupabaseMock({});
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        {
          data: {
            id: '00000000-0000-4000-8000-000000000010',
            ws_id: '00000000-0000-4000-8000-000000000020',
          },
          error: null,
        },
      ],
      task_board_shares: [
        { data: [], error: null },
        { data: [], error: null },
      ],
    });

    const result = await resolveTaskBoardAccess({
      boardId: '00000000-0000-4000-8000-000000000010',
      requiredPermission: 'edit',
      sbAdmin,
      supabase,
      user,
      wsId: '00000000-0000-4000-8000-000000000020',
    });

    expect(result).toMatchObject({
      error: expect.objectContaining({ status: 403 }),
    });
  });

  it('reports a member permission lookup failure on edit as a coded 500, not a 403', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: true });
    getPermissionsMock.mockResolvedValue(null);
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        {
          data: {
            id: '00000000-0000-4000-8000-000000000010',
            ws_id: '00000000-0000-4000-8000-000000000020',
          },
          error: null,
        },
      ],
    });

    try {
      const result = await resolveTaskBoardAccess({
        boardId: '00000000-0000-4000-8000-000000000010',
        requiredPermission: 'edit',
        sbAdmin,
        supabase: createSupabaseMock({}),
        user,
        wsId: '00000000-0000-4000-8000-000000000020',
      });

      expect(result).not.toHaveProperty('access');
      expect('error' in result && result.error.status).toBe(500);
      const body = 'error' in result ? await result.error.json() : null;
      expect(body).toEqual({
        error: 'Failed to verify workspace permissions',
        code: 'TASK_BOARD_PERMISSION_LOOKUP_FAILED',
      });
      expect(sbAdmin.from).not.toHaveBeenCalledWith('task_board_shares');
    } finally {
      consoleError.mockRestore();
    }
  });

  it('keeps member view access when the permission lookup fails on a read', async () => {
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: true });
    getPermissionsMock.mockResolvedValue(null);
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        {
          data: {
            id: '00000000-0000-4000-8000-000000000010',
            ws_id: '00000000-0000-4000-8000-000000000020',
          },
          error: null,
        },
      ],
    });

    const result = await resolveTaskBoardAccess({
      boardId: '00000000-0000-4000-8000-000000000010',
      requiredPermission: 'view',
      sbAdmin,
      supabase: createSupabaseMock({}),
      user,
      wsId: '00000000-0000-4000-8000-000000000020',
    });

    expect(result).toMatchObject({
      access: { mode: 'member', permission: 'view' },
    });
  });

  it('fails closed with the coded 500 for a member holding an edit share when the permission lookup fails', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: true });
    getPermissionsMock.mockResolvedValue(null);
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        {
          data: {
            id: '00000000-0000-4000-8000-000000000010',
            ws_id: '00000000-0000-4000-8000-000000000020',
          },
          error: null,
        },
      ],
      task_board_shares: [
        { data: [], error: null },
        {
          data: [
            {
              id: '00000000-0000-4000-8000-000000000030',
              board_id: '00000000-0000-4000-8000-000000000010',
              permission: 'edit',
              shared_with_email: 'guest@example.com',
              workspace_boards: {
                id: '00000000-0000-4000-8000-000000000010',
                ws_id: '00000000-0000-4000-8000-000000000020',
                name: 'Roadmap',
              },
            },
          ],
          error: null,
        },
      ],
    });

    try {
      const result = await resolveTaskBoardAccess({
        boardId: '00000000-0000-4000-8000-000000000010',
        requiredPermission: 'edit',
        sbAdmin,
        supabase: createSupabaseMock({}),
        user,
        wsId: '00000000-0000-4000-8000-000000000020',
      });

      expect(result).not.toHaveProperty('access');
      expect('error' in result && result.error.status).toBe(500);
      const body = 'error' in result ? await result.error.json() : null;
      expect(body).toEqual({
        error: 'Failed to verify workspace permissions',
        code: 'TASK_BOARD_PERMISSION_LOOKUP_FAILED',
      });
      expect(sbAdmin.from).not.toHaveBeenCalledWith('task_board_shares');
    } finally {
      consoleError.mockRestore();
    }
  });

  it('allows a workspace member without manage_projects through a direct board share', async () => {
    verifyWorkspaceMembershipTypeMock.mockResolvedValue({ ok: true });
    getPermissionsMock.mockResolvedValue({
      containsPermission: vi.fn().mockReturnValue(false),
    });
    const supabase = createSupabaseMock({});
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        {
          data: {
            id: '00000000-0000-4000-8000-000000000010',
            ws_id: '00000000-0000-4000-8000-000000000020',
          },
          error: null,
        },
      ],
      task_board_shares: [
        { data: [], error: null },
        {
          data: [
            {
              id: '00000000-0000-4000-8000-000000000030',
              board_id: '00000000-0000-4000-8000-000000000010',
              permission: 'edit',
              shared_with_email: 'guest@example.com',
              workspace_boards: {
                id: '00000000-0000-4000-8000-000000000010',
                ws_id: '00000000-0000-4000-8000-000000000020',
                name: 'Roadmap',
              },
            },
          ],
          error: null,
        },
      ],
    });

    const result = await resolveTaskBoardAccess({
      boardId: '00000000-0000-4000-8000-000000000010',
      requiredPermission: 'edit',
      sbAdmin,
      supabase,
      user,
      wsId: '00000000-0000-4000-8000-000000000020',
    });

    expect(result).toMatchObject({
      access: { mode: 'guest', permission: 'edit' },
      boardId: '00000000-0000-4000-8000-000000000010',
    });
  });

  it('allows a non-member recipient to view a directly shared board', async () => {
    const supabase = createSupabaseMock({});
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        {
          data: {
            id: '00000000-0000-4000-8000-000000000010',
            ws_id: '00000000-0000-4000-8000-000000000020',
          },
          error: null,
        },
      ],
      task_board_shares: [
        { data: [], error: null },
        {
          data: [
            {
              id: '00000000-0000-4000-8000-000000000030',
              board_id: '00000000-0000-4000-8000-000000000010',
              permission: 'view',
              shared_with_email: 'guest@example.com',
              workspace_boards: {
                id: '00000000-0000-4000-8000-000000000010',
                ws_id: '00000000-0000-4000-8000-000000000020',
                name: 'Roadmap',
              },
            },
          ],
          error: null,
        },
      ],
    });

    const result = await resolveTaskBoardAccess({
      boardId: '00000000-0000-4000-8000-000000000010',
      sbAdmin,
      supabase,
      user,
      wsId: '00000000-0000-4000-8000-000000000020',
    });

    expect(result).toMatchObject({
      access: { mode: 'guest', permission: 'view' },
      boardId: '00000000-0000-4000-8000-000000000010',
    });
  });

  it('rejects a view-only direct share when edit access is required', async () => {
    const supabase = createSupabaseMock({});
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        {
          data: {
            id: '00000000-0000-4000-8000-000000000010',
            ws_id: '00000000-0000-4000-8000-000000000020',
          },
          error: null,
        },
      ],
      task_board_shares: [
        { data: [], error: null },
        {
          data: [
            {
              id: '00000000-0000-4000-8000-000000000030',
              board_id: '00000000-0000-4000-8000-000000000010',
              permission: 'view',
              shared_with_email: 'guest@example.com',
              workspace_boards: {
                id: '00000000-0000-4000-8000-000000000010',
                ws_id: '00000000-0000-4000-8000-000000000020',
              },
            },
          ],
          error: null,
        },
      ],
    });

    const result = await resolveTaskBoardAccess({
      boardId: '00000000-0000-4000-8000-000000000010',
      requiredPermission: 'edit',
      sbAdmin,
      supabase,
      user,
      wsId: '00000000-0000-4000-8000-000000000020',
    });

    expect(result).toMatchObject({
      error: expect.objectContaining({ status: 403 }),
    });
  });

  it('starts the permission lookup only after membership is confirmed', async () => {
    let resolveMembership!: (value: { ok: boolean }) => void;
    verifyWorkspaceMembershipTypeMock.mockReturnValue(
      new Promise((resolve) => {
        resolveMembership = resolve;
      })
    );
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        {
          data: {
            id: '00000000-0000-4000-8000-000000000010',
            ws_id: '00000000-0000-4000-8000-000000000020',
          },
          error: null,
        },
      ],
    });

    const pending = resolveTaskBoardAccess({
      boardId: '00000000-0000-4000-8000-000000000010',
      sbAdmin,
      supabase: createSupabaseMock({}),
      user,
      wsId: '00000000-0000-4000-8000-000000000020',
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(getPermissionsMock).not.toHaveBeenCalled();

    resolveMembership({ ok: true });
    await expect(pending).resolves.toMatchObject({
      access: { mode: 'member', permission: 'edit' },
    });
    expect(getPermissionsMock).toHaveBeenCalledOnce();
  });

  it('starts no permission lookup for a guest whose scoped read was aborted', async () => {
    const controller = new AbortController();
    const readFetch = vi.fn<typeof fetch>(async () => {
      controller.signal.throwIfAborted();
      return new Response('[]');
    });
    verifyWorkspaceMembershipTypeMock.mockImplementation(async () => {
      controller.abort(new DOMException('deadline', 'TimeoutError'));
      return { error: 'membership_missing', ok: false };
    });
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        {
          data: {
            id: '00000000-0000-4000-8000-000000000010',
            ws_id: '00000000-0000-4000-8000-000000000020',
          },
          error: null,
        },
      ],
      task_board_shares: [{ data: [], error: null }],
    });

    await resolveTaskBoardAccess({
      boardId: '00000000-0000-4000-8000-000000000010',
      readFetch,
      sbAdmin,
      supabase: createSupabaseMock({}),
      user,
      wsId: '00000000-0000-4000-8000-000000000020',
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(controller.signal.aborted).toBe(true);
    expect(getPermissionsMock).not.toHaveBeenCalled();
  });

  it('ignores a failed permissions lookup for a non-member', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    getPermissionsMock.mockRejectedValue(new Error('permissions unavailable'));
    const sbAdmin = createSupabaseMock({
      workspace_boards: [
        {
          data: {
            id: '00000000-0000-4000-8000-000000000010',
            ws_id: '00000000-0000-4000-8000-000000000020',
          },
          error: null,
        },
      ],
      task_board_shares: [{ data: [], error: null }],
    });

    try {
      const result = await resolveTaskBoardAccess({
        boardId: '00000000-0000-4000-8000-000000000010',
        sbAdmin,
        supabase: createSupabaseMock({}),
        user,
        wsId: '00000000-0000-4000-8000-000000000020',
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(result).toMatchObject({
        error: expect.objectContaining({ status: 403 }),
      });
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});
