import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
  membership: vi.fn(),
  resolve: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/user', () => ({
  getVerifiedAuthEmail: vi.fn(async () => null),
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.resolve,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: vi.fn(async (wsId: string) => wsId),
  verifyWorkspaceMembershipType: mocks.membership,
}));

import { POST } from './route';

const WS = '00000000-0000-4000-8000-00000000000a';
const TASK = '00000000-0000-4000-8000-000000000001';
const SOURCE_BOARD = '00000000-0000-4000-8000-000000000010';
const OTHER_BOARD = '00000000-0000-4000-8000-000000000020';
const TARGET_LIST = '00000000-0000-4000-8000-000000000021';

type Row = Record<string, unknown>;

const sourceTask = {
  id: TASK,
  list_id: '00000000-0000-4000-8000-000000000011',
  completed: false,
  completed_at: null,
  closed_at: null,
  task_lists: {
    status: 'active',
    board_id: SOURCE_BOARD,
    workspace_boards: { ws_id: WS },
  },
};

const targetList = (overrides: Row = {}) => ({
  id: TARGET_LIST,
  board_id: SOURCE_BOARD,
  status: 'active',
  archived: false,
  deleted: false,
  workspace_boards: { ws_id: WS },
  ...overrides,
});

/**
 * Admin-client fake answering the move route and board-access lookups.
 * `updates` records the task updates sent to the move RPC.
 */
function arrange({ list, shares = [] }: { list: Row; shares?: Row[] }) {
  const updates: unknown[] = [];
  const rpc = (_name: string, args: { p_task_updates: unknown }) => {
    updates.push(args.p_task_updates);
    return {
      maybeSingle: async () => ({
        data: { id: TASK, list_id: TARGET_LIST },
        error: null,
      }),
    };
  };
  const from = (table: string) => {
    let taskReads = 0;
    const query: Record<string, unknown> = {
      select: () => query,
      eq: () => query,
      in: () => query,
      is: () => query,
      then: (resolve: (value: unknown) => unknown) =>
        resolve({
          data: table === 'task_board_shares' ? shares : [],
          error: null,
        }),
      maybeSingle: async () => {
        if (table === 'workspace_boards') {
          return { data: { id: SOURCE_BOARD, ws_id: WS }, error: null };
        }
        if (table === 'task_lists') return { data: list, error: null };
        taskReads += 1;
        return {
          data:
            taskReads === 1
              ? sourceTask
              : { ...sourceTask, list_id: TARGET_LIST, name: 'T' },
          error: null,
        };
      },
    };
    return query;
  };
  mocks.createAdminClient.mockResolvedValue({ from, rpc });
  return { updates };
}

function grantManageProjects(granted: boolean) {
  mocks.getPermissions.mockResolvedValue({
    containsPermission: (permission: string) =>
      granted && permission === 'manage_projects',
  });
}

async function move() {
  const response = await POST(
    new Request('https://tasks.example.com/api/move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ list_id: TARGET_LIST }),
    }),
    { params: Promise.resolve({ wsId: WS, taskId: TASK }) }
  );
  return response!;
}

describe('task move edit policy', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.resolve.mockResolvedValue({
      user: { id: 'user-1' },
      authError: null,
      supabase: {},
    });
    mocks.membership.mockResolvedValue({ ok: true, membershipType: 'MEMBER' });
    grantManageProjects(true);
  });

  it('denies a member without manage_projects with the PUT 403 before writing', async () => {
    grantManageProjects(false);
    const { updates } = arrange({ list: targetList() });

    const response = await move();

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: 'Workspace access denied',
    });
    expect(updates).toEqual([]);
  });

  it('reports a failed permission lookup as a coded 500 before writing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getPermissions.mockResolvedValue(null);
    const { updates } = arrange({ list: targetList() });

    const response = await move();

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: 'Failed to verify workspace permissions',
      code: 'TASK_BOARD_PERMISSION_LOOKUP_FAILED',
    });
    expect(updates).toEqual([]);
  });

  it('moves the task for a member with manage_projects', async () => {
    const { updates } = arrange({ list: targetList() });

    const response = await move();

    expect(response.status).toBe(200);
    expect(updates).toEqual([
      expect.objectContaining({ list_id: TARGET_LIST }),
    ]);
  });

  it('refuses a move into a list archived through the archived flag', async () => {
    const { updates } = arrange({ list: targetList({ archived: true }) });

    const response = await move();

    expect(response.status).toBe(400);
    expect(updates).toEqual([]);
  });

  describe('edit-share access without manage_projects', () => {
    const share = {
      id: '00000000-0000-4000-8000-000000000501',
      board_id: SOURCE_BOARD,
      permission: 'edit',
      workspace_boards: { id: SOURCE_BOARD, ws_id: WS },
    };

    beforeEach(() => grantManageProjects(false));

    it('allows a move within the shared board', async () => {
      const { updates } = arrange({ list: targetList(), shares: [share] });

      expect((await move()).status).toBe(200);
      expect(updates).toHaveLength(1);
    });

    it('refuses a move off the shared board', async () => {
      const { updates } = arrange({
        list: targetList({ board_id: OTHER_BOARD }),
        shares: [share],
      });

      const response = await move();

      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toEqual({
        error: 'Guests cannot move tasks outside the shared board',
      });
      expect(updates).toEqual([]);
    });
  });
});
