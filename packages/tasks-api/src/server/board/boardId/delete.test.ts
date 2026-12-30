import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: async (wsId: string) => wsId,
  verifyWorkspaceMembershipType: mocks.verifyWorkspaceMembershipType,
}));

import { handleBoardRouteDELETE } from './route';

const BOARD_ID = '00000000-0000-4000-8000-000000000456';
const CREATOR = 'creator';
const TRASHED = '2026-12-01T00:00:00.000Z';

type Board = { creator_id: string | null; deleted_at: string | null };

function admin(
  board: Board | null,
  {
    readError = null,
    deleteError = null,
    restoredMeanwhile = false,
  }: {
    readError?: unknown;
    deleteError?: unknown;
    restoredMeanwhile?: boolean;
  } = {}
) {
  const filters: unknown[][] = [];
  const remove = vi.fn(() => {
    const query = {
      eq: (...args: unknown[]) => {
        filters.push(args);
        return query;
      },
      not: (...args: unknown[]) => {
        filters.push(['not', ...args]);
        return query;
      },
      select: async () => ({
        data: restoredMeanwhile || deleteError ? [] : [{ id: BOARD_ID }],
        error: deleteError,
      }),
    };
    return query;
  });
  const read = {
    eq: () => read,
    maybeSingle: async () => ({ data: board, error: readError }),
  };
  return {
    client: {
      from: () => ({ delete: remove, select: () => read }),
    } as unknown as TypedSupabaseClient,
    filters,
    remove,
  };
}

function send(client: TypedSupabaseClient, userId: string) {
  return handleBoardRouteDELETE(
    new Request('http://localhost/board', { method: 'DELETE' }),
    { params: Promise.resolve({ boardId: BOARD_ID, wsId: 'ws-1' }) },
    {
      sbAdmin: client,
      supabase: {} as TypedSupabaseClient,
      user: { id: userId } as never,
    }
  );
}

function allow(...permissions: string[]) {
  mocks.getPermissions.mockResolvedValue({
    containsPermission: (id: string) => permissions.includes(id),
  });
}

describe('task board DELETE', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
    allow();
  });

  it('deletes a trashed board for its creator', async () => {
    const { client, filters } = admin({
      creator_id: CREATOR,
      deleted_at: TRASHED,
    });

    const response = await send(client, CREATOR);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ message: 'success' });
    expect(filters).toEqual([
      ['id', BOARD_ID],
      ['ws_id', 'ws-1'],
      ['not', 'deleted_at', 'is', null],
    ]);
  });

  it('deletes a trashed board for a member with manage_projects', async () => {
    allow('manage_projects');
    const { client, remove } = admin({
      creator_id: CREATOR,
      deleted_at: TRASHED,
    });

    expect((await send(client, 'member')).status).toBe(200);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      user: { id: 'member' },
      wsId: 'ws-1',
    });
  });

  it.each([
    ['without the permission', () => allow('manage_users')],
    [
      'when permissions cannot be read',
      () => mocks.getPermissions.mockResolvedValue(null),
    ],
  ])('keeps the board for another member %s', async (_name, arrange) => {
    arrange();
    for (const deleted_at of [TRASHED, null]) {
      for (const creator_id of [CREATOR, null]) {
        const { client, remove } = admin({ creator_id, deleted_at });

        expect((await send(client, 'member')).status).toBe(403);
        expect(remove).not.toHaveBeenCalled();
      }
    }
  });

  it.each(['membership_missing', 'membership_type_mismatch'])(
    'keeps the board for a creator who is no full member (%s)',
    async (error) => {
      mocks.verifyWorkspaceMembershipType.mockResolvedValue({
        error,
        ok: false,
      });
      const { client, remove } = admin({
        creator_id: CREATOR,
        deleted_at: TRASHED,
      });

      expect((await send(client, CREATOR)).status).toBe(403);
      expect(remove).not.toHaveBeenCalled();
    }
  );

  it('keeps a board that is not in the trash', async () => {
    allow('manage_projects');
    const { client, remove } = admin({ creator_id: CREATOR, deleted_at: null });

    const response = await send(client, CREATOR);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      message: 'Board must be moved to trash first',
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it('reports a board that was restored in between', async () => {
    const { client } = admin(
      { creator_id: CREATOR, deleted_at: TRASHED },
      { restoredMeanwhile: true }
    );

    expect((await send(client, CREATOR)).status).toBe(400);
  });

  it('answers 404 for a board outside the workspace', async () => {
    expect((await send(admin(null).client, CREATOR)).status).toBe(404);
  });

  it.each([{ readError: new Error('read') }, { deleteError: new Error('x') }])(
    'answers 500 when the database fails (%j)',
    async (failure) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { client } = admin(
        { creator_id: CREATOR, deleted_at: TRASHED },
        failure
      );

      expect((await send(client, CREATOR)).status).toBe(500);
      log.mockRestore();
    }
  );
});
