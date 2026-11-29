vi.mock('server-only', () => ({}));

import { createClient } from '@tuturuuu/supabase/next/server';
import {
  createWorkspaceTierFixture,
  tierCases,
  tierFixtureTime,
} from '@tuturuuu/utils/__tests__/workspace-tier-fixture';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const getUser = vi.fn();
  const workspacesEq = vi.fn();
  const tierFrom = vi.fn();
  const tierSchema = vi.fn();
  const usersMaybeSingle = vi.fn();
  const privateDetailsMaybeSingle = vi.fn();
  const taskBoardShareResults: Array<{ data: unknown; error: unknown }> = [];

  function createThenableQuery(result: { data: unknown; error: unknown }) {
    const query = {
      eq: vi.fn(() => query),
      is: vi.fn(() => query),
      select: vi.fn(() => query),
    };
    Object.defineProperty(query, 'then', {
      value: (
        resolve: (value: { data: unknown; error: unknown }) => unknown,
        reject?: (reason: unknown) => unknown
      ) => Promise.resolve(result).then(resolve, reject),
    });

    return query;
  }

  const sessionSupabase = {
    auth: {
      getUser,
    },
    from: vi.fn((table: string) => {
      if (table === 'users') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: usersMaybeSingle,
            })),
          })),
        };
      }

      if (table === 'user_private_details') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: privateDetailsMaybeSingle,
            })),
          })),
        };
      }

      throw new Error(`Unexpected session table: ${table}`);
    }),
  };

  const adminSupabase = {
    schema: tierSchema,
    from: vi.fn((table: string) => {
      if (table === 'workspaces') {
        return {
          select: vi.fn(() => ({
            eq: workspacesEq,
          })),
        };
      }

      if (table === 'task_board_shares') {
        return createThenableQuery(
          taskBoardShareResults.shift() ?? { data: [], error: null }
        );
      }

      return tierFrom(table);
    }),
  };

  return {
    adminSupabase,
    getUser,
    privateDetailsMaybeSingle,
    sessionSupabase,
    taskBoardShareResults,
    tierFrom,
    tierSchema,
    usersMaybeSingle,
    workspacesEq,
  };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.adminSupabase)),
  createClient: vi.fn(() => Promise.resolve(mocks.sessionSupabase)),
}));

describe('fetchWorkspaceSummaries', () => {
  let requests: URL[];
  afterEach(() => vi.useRealTimers());
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(tierFixtureTime);
    const fixture = createWorkspaceTierFixture();
    mocks.tierFrom.mockImplementation(fixture.client.from.bind(fixture.client));
    mocks.tierSchema.mockImplementation(
      fixture.client.schema.bind(fixture.client)
    );
    requests = fixture.requests;
    mocks.taskBoardShareResults.length = 0;
    mocks.getUser.mockResolvedValue({
      data: {
        user: {
          id: 'user-1',
        },
      },
    });
    mocks.usersMaybeSingle.mockResolvedValue({
      data: {
        display_name: 'Alex Nguyen',
        handle: 'alex',
        avatar_url: 'https://example.com/alex.png',
      },
    });
    mocks.privateDetailsMaybeSingle.mockResolvedValue({
      data: {
        email: 'alex@example.com',
      },
    });
  });

  it('preserves soft-deletion metadata for mobile presentation', async () => {
    mocks.workspacesEq.mockResolvedValue({
      data: [
        {
          id: 'archived-workspace',
          name: 'Archived',
          personal: false,
          avatar_url: null,
          logo_url: null,
          deleted: true,
          creator_id: 'user-1',
        },
      ],
      error: null,
    });
    const { fetchWorkspaceSummaries } =
      await import('@tuturuuu/ui/lib/workspace-actions');
    const summaries = await fetchWorkspaceSummaries();
    expect(summaries).toEqual([
      expect.objectContaining({ id: 'archived-workspace', deleted: true }),
    ]);
  });

  it('resolves member tiers in one batch and keeps personal profile overrides', async () => {
    mocks.workspacesEq.mockResolvedValue({
      data: tierCases.map(([id], index) => ({
        id,
        name: id,
        personal: index === 0,
        avatar_url: null,
        logo_url: null,
        creator_id: index === 0 ? 'user-1' : 'owner-2',
      })),
      error: null,
    });

    const { fetchWorkspaceSummaries } =
      await import('@tuturuuu/ui/lib/workspace-actions');
    const workspaces = await fetchWorkspaceSummaries();

    expect(workspaces.map(({ id, tier }) => [id, tier])).toEqual(tierCases);
    expect(workspaces[0]).toMatchObject({
      access_type: 'member',
      name: 'Alex Nguyen',
      avatar_url: 'https://example.com/alex.png',
      created_by_me: true,
    });
    expect(mocks.workspacesEq).toHaveBeenCalledWith(
      'workspace_members.user_id',
      'user-1'
    );
    expect(requests).toHaveLength(3);
    const grantQuery = requests.find(({ pathname }) =>
      pathname.endsWith('/workspace_review_plan_grants')
    )?.searchParams;
    expect(grantQuery?.get('ws_id')).toBe(
      `in.(${tierCases.map(([id]) => id).join(',')})`
    );
    expect(grantQuery?.get('select')).toBe('ws_id,tier');
  });

  it('stops before privileged reads for signed-out callers', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });

    const { fetchWorkspaceSummaries } =
      await import('@tuturuuu/ui/lib/workspace-actions');

    await expect(fetchWorkspaceSummaries()).resolves.toEqual([]);
    expect(mocks.adminSupabase.from).not.toHaveBeenCalled();
    expect(mocks.tierSchema).not.toHaveBeenCalled();
  });

  it('includes direct board guest workspaces without adding them as member workspaces', async () => {
    mocks.workspacesEq.mockResolvedValue({
      data: [],
      error: null,
    });
    mocks.taskBoardShareResults.push(
      {
        data: [
          {
            board_id: 'board-1',
            permission: 'edit',
            workspace_boards: {
              id: 'board-1',
              ws_id: 'guest-ws',
              workspaces: {
                id: 'guest-ws',
                name: 'Shared workspace',
                personal: false,
                avatar_url: null,
                logo_url: null,
                creator_id: 'owner-1',
              },
            },
          },
        ],
        error: null,
      },
      { data: [], error: null }
    );

    const { fetchWorkspaceSummaries } =
      await import('@tuturuuu/ui/lib/workspace-actions');

    await expect(fetchWorkspaceSummaries()).resolves.toEqual([
      expect.objectContaining({
        access_type: 'guest',
        guest_board_count: 1,
        guest_highest_permission: 'edit',
        guest_landing_path: '/tasks/boards/board-1',
        guest_products: ['tasks'],
        id: 'guest-ws',
        name: 'Shared workspace',
        tier: null,
      }),
    ]);
    expect(mocks.tierSchema).not.toHaveBeenCalled();
    expect(requests).toHaveLength(0);
  });

  it('keeps shared personal guest workspaces distinct from the current user profile', async () => {
    mocks.workspacesEq.mockResolvedValue({
      data: [],
      error: null,
    });
    mocks.taskBoardShareResults.push(
      {
        data: [
          {
            board_id: 'board-1',
            permission: 'view',
            workspace_boards: {
              id: 'board-1',
              ws_id: 'owner-personal-ws',
              workspaces: {
                id: 'owner-personal-ws',
                name: 'Minh Personal',
                personal: true,
                avatar_url: 'https://example.com/minh.png',
                logo_url: null,
                creator_id: 'owner-1',
              },
            },
          },
        ],
        error: null,
      },
      { data: [], error: null }
    );

    const { fetchWorkspaceSummaries } =
      await import('@tuturuuu/ui/lib/workspace-actions');

    await expect(fetchWorkspaceSummaries()).resolves.toEqual([
      expect.objectContaining({
        access_type: 'guest',
        avatar_url: 'https://example.com/minh.png',
        guest_products: ['tasks'],
        id: 'owner-personal-ws',
        name: 'Minh Personal',
        personal: true,
      }),
    ]);
  });

  it('forwards request headers to createClient when provided', async () => {
    mocks.workspacesEq.mockResolvedValue({
      data: [],
      error: null,
    });

    const { fetchWorkspaceSummaries } =
      await import('@tuturuuu/ui/lib/workspace-actions');

    const request = new Request('https://example.com/api/v1/workspaces', {
      headers: {
        Authorization: 'Bearer test-token',
      },
    });

    await fetchWorkspaceSummaries({ request });

    expect(createClient).toHaveBeenCalledWith(request);
  });

  it('uses a provided authenticated user without resolving Supabase auth again', async () => {
    mocks.workspacesEq.mockResolvedValue({
      data: [],
      error: null,
    });

    const { fetchWorkspaceSummaries } =
      await import('@tuturuuu/ui/lib/workspace-actions');

    await fetchWorkspaceSummaries({
      supabase: mocks.sessionSupabase as never,
      userId: 'app-session-user',
    });

    expect(createClient).not.toHaveBeenCalled();
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.workspacesEq).toHaveBeenCalledWith(
      'workspace_members.user_id',
      'app-session-user'
    );
  });

  it('ranks workspace summaries with fuzzy search and applies the requested limit', async () => {
    mocks.workspacesEq.mockResolvedValue({
      data: [
        {
          id: 'alpha-ws',
          name: 'Alpha Workspace',
          personal: false,
          avatar_url: null,
          logo_url: null,
          creator_id: 'owner-2',
          workspace_members: [{ user_id: 'user-1' }],
        },
        {
          id: 'zeta-ws',
          name: 'Zeta Operations',
          personal: false,
          avatar_url: null,
          logo_url: null,
          creator_id: 'owner-3',
          workspace_members: [{ user_id: 'user-1' }],
        },
        {
          id: 'beta-ws',
          name: 'zeta-ws',
          personal: false,
          avatar_url: null,
          logo_url: null,
          creator_id: 'owner-4',
          workspace_members: [{ user_id: 'user-1' }],
        },
      ],
      error: null,
    });

    const { fetchWorkspaceSummaries } =
      await import('@tuturuuu/ui/lib/workspace-actions');

    await expect(
      fetchWorkspaceSummaries({ limit: 1, query: 'zeta' })
    ).resolves.toEqual([
      expect.objectContaining({
        id: 'zeta-ws',
        name: 'Zeta Operations',
      }),
    ]);

    await expect(
      fetchWorkspaceSummaries({ limit: 1, query: 'zeta-ws' })
    ).resolves.toEqual([expect.objectContaining({ id: 'zeta-ws' })]);
  });
});
