import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWorkspaceAccessClient,
  type WorkspaceAccessStore,
} from '@/__tests__/workspace-access-store';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const VICTIM_ID = '44444444-4444-4444-8444-444444444444';
const WS_ID = '22222222-2222-4222-8222-222222222222';
const OWN_PERSONAL_WS_ID = '55555555-5555-4555-8555-555555555555';
const VICTIM_PERSONAL_WS_ID = '66666666-6666-4666-8666-666666666666';
const OTHER_TEAM_WS_ID = '77777777-7777-4777-8777-777777777777';
const MISSING_WS_ID = '88888888-8888-4888-8888-888888888888';

// The caller is a guest in WS_ID and holds a legacy member row in the
// victim's personal workspace, which must not grant access.
const STORE: WorkspaceAccessStore = {
  workspaces: [
    { id: WS_ID, personal: false, creator_id: VICTIM_ID },
    { id: OWN_PERSONAL_WS_ID, personal: true, creator_id: USER_ID },
    { id: VICTIM_PERSONAL_WS_ID, personal: true, creator_id: VICTIM_ID },
    { id: OTHER_TEAM_WS_ID, personal: false, creator_id: VICTIM_ID },
  ],
  members: [
    { ws_id: WS_ID, user_id: USER_ID },
    { ws_id: VICTIM_PERSONAL_WS_ID, user_id: USER_ID },
    { ws_id: OTHER_TEAM_WS_ID, user_id: VICTIM_ID },
  ],
};

const mocks = vi.hoisted(() => {
  const rpc = vi.fn();
  const supabase = {
    rpc,
    from: vi.fn((table: string) => {
      if (table === 'user_board_list_overrides') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => Promise.resolve({ data: [], error: null })),
          })),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
  return { admin: null as unknown, rpc, supabase };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.admin)),
}));

vi.mock('@/lib/workspace-helper', () => ({
  normalizeWorkspaceId: vi.fn((wsId: string) => Promise.resolve(wsId)),
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        context: { supabase: typeof mocks.supabase; user: { id: string } }
      ) => Promise<Response>
    ) =>
    (request: NextRequest) =>
      handler(request, { supabase: mocks.supabase, user: { id: USER_ID } }),
}));

async function readDashboard(wsId = WS_ID) {
  const { GET } = await import('./route');
  return GET(
    new Request(
      `http://localhost/api/v1/users/me/tasks?wsId=${wsId}&isPersonal=false`
    ) as NextRequest
  );
}

describe('GET /api/v1/users/me/tasks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.admin = createWorkspaceAccessClient(STORE);
  });

  it('returns empty buckets when the caller has no tasks', async () => {
    mocks.rpc.mockResolvedValue({ data: [], error: null });

    const response = await readDashboard();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      overdue: [],
      today: [],
      upcoming: [],
      totalActiveTasks: 0,
    });
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_user_tasks_with_relations',
      expect.objectContaining({ p_user_id: USER_ID, p_ws_id: WS_ID })
    );
  });

  it('maps a workspace access denial to a generic 403', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'Workspace access denied' },
    });

    const response = await readDashboard();
    const body = await response.text();

    expect(response.status).toBe(403);
    expect(JSON.parse(body)).toEqual({ error: 'Forbidden' });
    expect(body).not.toContain('Workspace access denied');
  });

  it('keeps other RPC failures as 500', async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { code: 'XX000', message: 'internal failure' },
    });

    const response = await readDashboard();

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: 'Failed to fetch tasks',
    });
  });

  // An app-session caller's context client is a service-role client, so the
  // RPC applies no workspace check and the route must refuse the scope itself.
  describe('app-session workspace scope', () => {
    beforeEach(() => {
      mocks.rpc.mockResolvedValue({ data: [], error: null });
    });

    it.each([
      ['their own personal workspace', OWN_PERSONAL_WS_ID],
      ['a workspace where they are a guest member', WS_ID],
    ])('reads %s', async (_label, wsId) => {
      const response = await readDashboard(wsId);

      expect(response.status).toBe(200);
      expect(mocks.rpc).toHaveBeenCalledWith(
        'get_user_tasks_with_relations',
        expect.objectContaining({ p_user_id: USER_ID, p_ws_id: wsId })
      );
    });

    it.each([
      [
        "another user's personal workspace despite a legacy member row",
        VICTIM_PERSONAL_WS_ID,
      ],
      ["another member's workspace they do not belong to", OTHER_TEAM_WS_ID],
      ['a workspace that does not exist', MISSING_WS_ID],
    ])('refuses %s with a generic 403', async (_label, wsId) => {
      const response = await readDashboard(wsId);

      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toEqual({ error: 'Forbidden' });
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('answers 500 without reading tasks when the scope lookup fails', async () => {
      mocks.admin = createWorkspaceAccessClient({
        ...STORE,
        failOn: 'workspaces',
      });

      const response = await readDashboard(WS_ID);

      expect(response.status).toBe(500);
      expect(mocks.rpc).not.toHaveBeenCalled();
    });
  });

  // The personal dashboard spans workspaces and follows the caller's current
  // memberships.
  describe('personal scope', () => {
    const row = (name: string, wsId: string) => ({
      task_id: `task-${name}`,
      task_name: `Task ${name}`,
      task_priority: 'normal',
      task_end_date: null,
      task_created_at: '2026-12-01T00:00:00.000Z',
      override_self_managed: null,
      list_data: {
        id: `list-${name}`,
        name: `List ${name}`,
        status: 'active',
        board: { id: `board-${name}`, name: `Board ${name}`, ws_id: wsId },
      },
      assignees_data: [],
      labels_data: [],
      projects_data: [],
    });

    async function readPersonalDashboard() {
      const { GET } = await import('./route');
      return GET(
        new Request(
          'http://localhost/api/v1/users/me/tasks?isPersonal=true'
        ) as NextRequest
      );
    }

    beforeEach(() => {
      mocks.rpc.mockResolvedValue({
        data: [
          row('own', OWN_PERSONAL_WS_ID),
          row('guest', WS_ID),
          row('former', OTHER_TEAM_WS_ID),
          row('other-personal', VICTIM_PERSONAL_WS_ID),
        ],
        error: null,
      });
    });

    it('returns the tasks of workspaces the caller belongs to now', async () => {
      const response = await readPersonalDashboard();

      expect(response.status).toBe(200);
      const body = await response.json();
      const ids = [...body.overdue, ...body.today, ...body.upcoming].map(
        (task: { id: string }) => task.id
      );
      expect(ids.sort()).toEqual(['task-guest', 'task-own']);
      expect(body.totalActiveTasks).toBe(2);
    });

    it('leaves workspace labels and projects out of a shared board', async () => {
      const metadata = {
        labels_data: [{ label: { id: 'label-1' } }],
        projects_data: [{ project: { id: 'project-1' } }],
      };
      mocks.rpc.mockResolvedValue({
        data: [
          { ...row('guest', WS_ID), ...metadata },
          { ...row('former', OTHER_TEAM_WS_ID), ...metadata },
          { ...row('other-personal', VICTIM_PERSONAL_WS_ID), ...metadata },
        ],
        error: null,
      });
      mocks.admin = createWorkspaceAccessClient({
        ...STORE,
        shares: ['board-former', 'board-other-personal'].map((board_id) => ({
          board_id,
          permission: 'view',
          shared_with_user_id: USER_ID,
        })),
      });

      const body = await (await readPersonalDashboard()).json();
      const metadataByTask = Object.fromEntries(
        body.upcoming.map(
          (task: { id: string; labels: unknown[]; projects: unknown[] }) => [
            task.id,
            [task.labels.length, task.projects.length],
          ]
        )
      );

      expect(metadataByTask).toEqual({
        'task-guest': [1, 1],
        'task-former': [0, 0],
        'task-other-personal': [0, 0],
      });
    });

    it('answers 500 when a membership lookup fails', async () => {
      mocks.admin = createWorkspaceAccessClient({
        ...STORE,
        failOn: 'workspace_members',
      });

      expect((await readPersonalDashboard()).status).toBe(500);
    });
  });
});
