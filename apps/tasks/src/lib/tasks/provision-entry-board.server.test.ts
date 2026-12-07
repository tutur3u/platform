// @vitest-environment node
import { InternalApiError } from '@tuturuuu/internal-api';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  provisionEntryTaskBoard: vi.fn(),
  resolveAuthenticatedSessionUser: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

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

vi.mock('./entry-task-board', () => ({
  provisionEntryTaskBoard: (...args: unknown[]) =>
    mocks.provisionEntryTaskBoard(...args),
}));

import {
  provisionAuthorizedEntryBoard,
  renameAuthorizedBoardDefaultLists,
} from './provision-entry-board.server';

const TEAM_WS_ID = '22222222-2222-4222-8222-222222222222';
const BOARD_ID = '33333333-3333-4333-8333-333333333333';
const USER = { id: '11111111-1111-4111-8111-000000000001' };

function makeHeaders(cookie = 'sb-auth-token=valid') {
  return new Headers({ cookie });
}

describe('provision-entry-board.server', () => {
  const supabaseUserClient = { tag: 'user-client' };
  const adminClient = {
    from: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      authError: null,
      supabase: supabaseUserClient,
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
    mocks.createAdminClient.mockResolvedValue(adminClient);
  });

  it('rejects unauthenticated requests with 401 without calling admin client', async () => {
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      authError: new Error('No session'),
      supabase: null,
      user: null,
    });

    await expect(
      provisionAuthorizedEntryBoard(TEAM_WS_ID, 'Tasks', new Headers())
    ).rejects.toMatchObject({
      name: 'InternalApiError',
      status: 401,
    });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.provisionEntryTaskBoard).not.toHaveBeenCalled();
  });

  it('rejects members without manage_projects permission with 403', async () => {
    mocks.getPermissions.mockResolvedValue({
      containsPermission: () => false,
    });

    await expect(
      provisionAuthorizedEntryBoard(TEAM_WS_ID, 'Tasks', makeHeaders())
    ).rejects.toMatchObject({
      name: 'InternalApiError',
      status: 403,
    });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.provisionEntryTaskBoard).not.toHaveBeenCalled();
  });

  it('rejects non-members with 403 without calling admin client', async () => {
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      ok: false,
      error: null,
    });

    await expect(
      provisionAuthorizedEntryBoard(TEAM_WS_ID, 'Tasks', makeHeaders())
    ).rejects.toMatchObject({
      name: 'InternalApiError',
      status: 403,
    });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('returns 500 on membership lookup failure without calling admin client', async () => {
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      ok: false,
      error: 'membership_lookup_failed',
    });

    await expect(
      provisionAuthorizedEntryBoard(TEAM_WS_ID, 'Tasks', makeHeaders())
    ).rejects.toMatchObject({
      name: 'InternalApiError',
      status: 500,
    });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('provisions entry board idempotently under the verified user identity', async () => {
    mocks.provisionEntryTaskBoard
      .mockResolvedValueOnce({
        board: { id: BOARD_ID, name: 'Tasks' },
        created: true,
      })
      .mockResolvedValueOnce({
        board: { id: BOARD_ID, name: 'Tasks' },
        created: false,
      });

    const headers = makeHeaders();
    const first = await provisionAuthorizedEntryBoard(
      TEAM_WS_ID,
      '  Tasks  ',
      headers
    );
    const second = await provisionAuthorizedEntryBoard(
      TEAM_WS_ID,
      'Tasks',
      headers
    );

    expect(first).toEqual({
      board: { id: BOARD_ID, name: 'Tasks' },
      created: true,
      wsId: TEAM_WS_ID,
    });
    expect(second).toEqual({
      board: { id: BOARD_ID, name: 'Tasks' },
      created: false,
      wsId: TEAM_WS_ID,
    });
    expect(mocks.resolveAuthenticatedSessionUser).toHaveBeenCalledWith({
      headers,
    });
    expect(mocks.provisionEntryTaskBoard).toHaveBeenCalledWith(adminClient, {
      ws_id: TEAM_WS_ID,
      name: 'Tasks',
      icon: null,
      creator_id: USER.id,
    });
  });

  it('maps Postgres 23505 unique violations to 409 TASK_BOARD_NAME_EXISTS', async () => {
    mocks.provisionEntryTaskBoard.mockRejectedValueOnce({ code: '23505' });

    await expect(
      provisionAuthorizedEntryBoard(TEAM_WS_ID, 'Tasks', makeHeaders())
    ).rejects.toEqual(
      expect.objectContaining({
        status: 409,
        code: 'TASK_BOARD_NAME_EXISTS',
      })
    );
  });

  it('renames only matching default lists on a board owned by the authorized workspace', async () => {
    const updates: Array<{ id: string; boardId: string; name: string }> = [];
    adminClient.from.mockImplementation((table: string) => {
      if (table === 'workspace_boards') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { id: BOARD_ID } }),
              }),
            }),
          }),
        };
      }
      if (table === 'task_lists') {
        return {
          select: () => ({
            eq: () => ({
              eq: async () => ({
                data: [
                  { id: 'list-1', name: 'To Do' },
                  { id: 'list-2', name: 'Custom' },
                  { id: 'list-3', name: 'toString' },
                ],
                error: null,
              }),
            }),
          }),
          update: (payload: { name: string }) => ({
            eq: (_col1: string, id: string) => ({
              eq: async (_col2: string, boardId: string) => {
                updates.push({ id, boardId, name: payload.name });
                return { error: null };
              },
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    await renameAuthorizedBoardDefaultLists(
      TEAM_WS_ID,
      BOARD_ID,
      { 'To Do': 'Cần làm', Done: 'Hoàn thành' },
      makeHeaders()
    );

    expect(updates).toEqual([
      { id: 'list-1', boardId: BOARD_ID, name: 'Cần làm' },
    ]);
  });

  it('skips list renames when the board does not belong to the authorized workspace', async () => {
    const listSelect = vi.fn();
    adminClient.from.mockImplementation((table: string) => {
      if (table === 'workspace_boards') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null }),
              }),
            }),
          }),
        };
      }
      if (table === 'task_lists') {
        return { select: listSelect };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    await renameAuthorizedBoardDefaultLists(
      TEAM_WS_ID,
      BOARD_ID,
      { 'To Do': 'Cần làm' },
      makeHeaders()
    );

    expect(listSelect).not.toHaveBeenCalled();
  });

  it('propagates 403 when renaming lists without manage_projects permission', async () => {
    mocks.getPermissions.mockResolvedValue({
      containsPermission: () => false,
    });

    await expect(
      renameAuthorizedBoardDefaultLists(
        TEAM_WS_ID,
        BOARD_ID,
        { 'To Do': 'Cần làm' },
        makeHeaders()
      )
    ).rejects.toBeInstanceOf(InternalApiError);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });
});
