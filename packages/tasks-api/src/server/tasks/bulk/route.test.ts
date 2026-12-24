import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const getUser = vi.fn();
  const normalizeWorkspaceId = vi.fn();
  const resolveAuthenticatedSessionUser = vi.fn();
  const sourceWorkspaceMembersIn = vi.fn();
  const workspaceMembersMaybeSingle = vi.fn();

  const taskListMaybeSingle = vi.fn();
  const externalTasksIs = vi.fn();
  const tasksEq = vi.fn();
  const taskAssigneesIn = vi.fn();
  const taskProjectsMaybeSingle = vi.fn();
  const taskUserOverrideLabelsInsert = vi.fn();
  const taskUserOverridesUpsert = vi.fn();
  const taskCalendarEventsDeleteEq = vi.fn();
  const taskCalendarEventsDeleteIn = vi.fn();
  const taskCalendarEventsSelectEq = vi.fn();
  const taskSchedulingSettingsDeleteEq = vi.fn();
  const workspaceLabelsMaybeSingle = vi.fn();
  const workspaceCalendarEventsDeleteIn = vi.fn();
  const workspaceCalendarEventsSelectEq = vi.fn();
  const workspacesMaybeSingle = vi.fn();
  const rpc = vi.fn();

  const sessionSupabase = {
    auth: {
      getUser,
    },
    from: vi.fn((table: string) => {
      if (table === 'workspace_members') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              in: sourceWorkspaceMembersIn,
              eq: vi.fn(() => ({
                maybeSingle: workspaceMembersMaybeSingle,
              })),
            })),
          })),
        };
      }

      if (table === 'workspace_task_labels') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: workspaceLabelsMaybeSingle,
              })),
            })),
          })),
        };
      }

      throw new Error(`Unexpected session table: ${table}`);
    }),
  };

  const adminSupabase = {
    from: vi.fn((table: string) => {
      if (table === 'task_lists') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: taskListMaybeSingle,
            })),
          })),
        };
      }

      if (table === 'tasks') {
        return {
          select: vi.fn(() => ({
            in: vi.fn(() => ({
              eq: tasksEq,
              is: externalTasksIs,
            })),
          })),
        };
      }

      if (table === 'task_assignees') {
        return {
          select: vi.fn(() => ({
            in: taskAssigneesIn,
          })),
        };
      }

      if (table === 'task_projects') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: taskProjectsMaybeSingle,
              })),
            })),
          })),
        };
      }

      if (table === 'task_user_overrides') {
        return {
          upsert: taskUserOverridesUpsert,
        };
      }

      if (table === 'task_user_override_labels') {
        return {
          insert: taskUserOverrideLabelsInsert,
        };
      }

      if (table === 'task_calendar_events') {
        return {
          select: vi.fn(() => ({
            eq: taskCalendarEventsSelectEq,
          })),
          delete: vi.fn(() => ({
            eq: taskCalendarEventsDeleteEq,
            in: taskCalendarEventsDeleteIn,
          })),
        };
      }

      if (table === 'task_user_scheduling_settings') {
        return {
          delete: vi.fn(() => ({
            eq: taskSchedulingSettingsDeleteEq,
          })),
        };
      }

      if (table === 'workspace_calendar_events') {
        return {
          select: vi.fn(() => ({
            eq: workspaceCalendarEventsSelectEq,
          })),
          delete: vi.fn(() => ({
            in: workspaceCalendarEventsDeleteIn,
          })),
        };
      }

      if (table === 'workspaces') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: workspacesMaybeSingle,
            })),
          })),
        };
      }

      throw new Error(`Unexpected admin table: ${table}`);
    }),
    rpc,
  };

  return {
    adminSupabase,
    externalTasksIs,
    getUser,
    normalizeWorkspaceId,
    resolveAuthenticatedSessionUser,
    rpc,
    sessionSupabase,
    sourceWorkspaceMembersIn,
    taskAssigneesIn,
    taskCalendarEventsDeleteEq,
    taskCalendarEventsDeleteIn,
    taskCalendarEventsSelectEq,
    taskListMaybeSingle,
    taskProjectsMaybeSingle,
    taskSchedulingSettingsDeleteEq,
    taskUserOverrideLabelsInsert,
    taskUserOverridesUpsert,
    tasksEq,
    workspaceCalendarEventsDeleteIn,
    workspaceCalendarEventsSelectEq,
    workspaceLabelsMaybeSingle,
    workspaceMembersMaybeSingle,
    workspacesMaybeSingle,
  };
});

vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: (
    ...args: Parameters<typeof mocks.resolveAuthenticatedSessionUser>
  ) => mocks.resolveAuthenticatedSessionUser(...args),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.adminSupabase)),
  createClient: vi.fn(() => Promise.resolve(mocks.sessionSupabase)),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: (
    ...args: Parameters<typeof mocks.normalizeWorkspaceId>
  ) => mocks.normalizeWorkspaceId(...args),
  verifyWorkspaceMembershipType: vi.fn(() =>
    Promise.resolve({ ok: true, membershipType: 'MEMBER' as const })
  ),
}));
vi.mock('../../board-access', () => import('./member-edit.test-fixture'));

describe('task bulk route', () => {
  const asNextRequest = (request: Request) => request as unknown as NextRequest;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-09T10:00:00.000Z'));

    mocks.getUser.mockResolvedValue({
      data: {
        user: {
          id: '11111111-1111-4111-8111-111111111111',
        },
      },
      error: null,
    });
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      user: { id: '11111111-1111-4111-8111-111111111111' },
      authError: null,
    });
    mocks.normalizeWorkspaceId.mockResolvedValue(
      '00000000-0000-0000-0000-000000000000'
    );

    mocks.workspaceMembersMaybeSingle.mockResolvedValue({
      data: {
        user_id: '11111111-1111-4111-8111-111111111111',
      },
      error: null,
    });

    mocks.taskListMaybeSingle.mockResolvedValue({
      data: {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        status: 'active',
        deleted: false,
        workspace_boards: {
          ws_id: '00000000-0000-0000-0000-000000000000',
        },
      },
      error: null,
    });

    mocks.tasksEq.mockResolvedValue({
      data: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          list_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          completed: false,
          completed_at: null,
          closed_at: null,
          task_lists: {
            status: 'active',
            board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            workspace_boards: {
              ws_id: '00000000-0000-0000-0000-000000000000',
            },
          },
        },
        {
          id: '33333333-3333-4333-8333-333333333333',
          list_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          completed: false,
          completed_at: null,
          closed_at: null,
          task_lists: {
            status: 'active',
            board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            workspace_boards: {
              ws_id: '00000000-0000-0000-0000-000000000000',
            },
          },
        },
      ],
      error: null,
    });

    mocks.taskAssigneesIn.mockResolvedValue({ data: [], error: null });
    mocks.externalTasksIs.mockResolvedValue({ data: [], error: null });
    mocks.sourceWorkspaceMembersIn.mockResolvedValue({ data: [], error: null });
    mocks.taskUserOverridesUpsert.mockResolvedValue({ error: null });
    mocks.taskUserOverrideLabelsInsert.mockResolvedValue({ error: null });
    mocks.workspaceCalendarEventsSelectEq.mockResolvedValue({
      data: [],
      error: null,
    });
    mocks.taskCalendarEventsSelectEq.mockResolvedValue({
      data: [],
      error: null,
    });
    mocks.taskCalendarEventsDeleteIn.mockResolvedValue({ error: null });
    mocks.workspaceCalendarEventsDeleteIn.mockResolvedValue({ error: null });
    mocks.taskCalendarEventsDeleteEq.mockResolvedValue({ error: null });
    mocks.taskSchedulingSettingsDeleteEq.mockResolvedValue({ error: null });
    mocks.taskProjectsMaybeSingle.mockResolvedValue({
      data: { id: '44444444-4444-4444-8444-444444444444' },
      error: null,
    });
    mocks.workspaceLabelsMaybeSingle.mockResolvedValue({
      data: { id: '55555555-5555-4555-8555-555555555555' },
      error: null,
    });
    mocks.workspacesMaybeSingle.mockResolvedValue({
      data: { personal: true },
      error: null,
    });

    mocks.rpc
      .mockResolvedValueOnce({ data: [{ id: 'ok-1' }], error: null })
      .mockResolvedValueOnce({
        data: null,
        error: new Error('task failed'),
      });
  });

  it('returns partial success for bulk update_fields and continues processing', async () => {
    const { POST } = await import('./route.js');

    const response = await POST(
      asNextRequest(
        new Request('http://localhost/api/v1/workspaces/ws-1/tasks/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskIds: [
              '22222222-2222-4222-8222-222222222222',
              '33333333-3333-4333-8333-333333333333',
            ],
            operation: {
              type: 'update_fields',
              updates: {
                priority: 'high',
              },
            },
          }),
        })
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        successCount: 1,
        failCount: 1,
        succeededTaskIds: ['22222222-2222-4222-8222-222222222222'],
        failures: [
          {
            taskId: '33333333-3333-4333-8333-333333333333',
            error: 'task failed',
          },
        ],
      })
    );

    expect(mocks.rpc).toHaveBeenCalledTimes(3);
    expect(mocks.rpc).toHaveBeenNthCalledWith(
      1,
      'update_task_fields_with_actor',
      expect.objectContaining({
        p_task_id: '22222222-2222-4222-8222-222222222222',
        p_actor_user_id: '11111111-1111-4111-8111-111111111111',
      })
    );
    expect(mocks.rpc).toHaveBeenNthCalledWith(
      2,
      'update_task_fields_with_actor',
      expect.objectContaining({
        p_task_id: '33333333-3333-4333-8333-333333333333',
        p_actor_user_id: '11111111-1111-4111-8111-111111111111',
      })
    );
    expect(mocks.rpc).toHaveBeenNthCalledWith(3, 'get_task_capacity_rules', {
      p_board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    });
  });

  it('uses an injected satellite actor for bulk due-date updates', async () => {
    const { handleTaskBulkRoutePOST } = await import('./route.js');
    const taskId = '22222222-2222-4222-8222-222222222222';
    const endDate = '2026-07-13T16:59:59.999Z';

    mocks.resolveAuthenticatedSessionUser.mockClear();
    mocks.rpc.mockReset();
    mocks.rpc.mockResolvedValueOnce({ data: [{ id: taskId }], error: null });
    mocks.tasksEq.mockResolvedValueOnce({
      data: [
        {
          id: taskId,
          list_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          completed: false,
          completed_at: null,
          closed_at: null,
          task_lists: {
            status: 'active',
            board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            workspace_boards: {
              ws_id: '00000000-0000-0000-0000-000000000000',
            },
          },
        },
      ],
      error: null,
    });

    const response = await handleTaskBulkRoutePOST(
      asNextRequest(
        new Request('http://localhost/api/v1/workspaces/ws-1/tasks/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskIds: [taskId],
            operation: {
              type: 'update_fields',
              updates: { end_date: endDate },
            },
          }),
        })
      ),
      { params: Promise.resolve({ wsId: 'ws-1' }) },
      {
        supabase: mocks.sessionSupabase as never,
        user: {
          id: '99999999-9999-4999-8999-999999999999',
        } as never,
      }
    );

    expect(response.status).toBe(200);
    expect(mocks.resolveAuthenticatedSessionUser).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith('update_task_fields_with_actor', {
      p_actor_user_id: '99999999-9999-4999-8999-999999999999',
      p_task_id: taskId,
      p_task_updates: { end_date: endDate },
    });
  });

  it('removes linked calendar artifacts after bulk soft delete', async () => {
    const { POST } = await import('./route.js');

    const taskId = '22222222-2222-4222-8222-222222222222';
    const ws_id = '00000000-0000-0000-0000-000000000000';
    mocks.rpc.mockReset();
    mocks.rpc.mockResolvedValueOnce({ data: [{ id: taskId }], error: null });
    mocks.tasksEq.mockResolvedValueOnce({
      data: [
        {
          id: taskId,
          list_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          completed: false,
          completed_at: null,
          closed_at: null,
          task_lists: {
            status: 'active',
            board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            workspace_boards: { ws_id },
          },
        },
      ],
      error: null,
    });
    mocks.workspaceCalendarEventsSelectEq.mockResolvedValueOnce({
      data: [{ id: 'event-direct', ws_id }],
      error: null,
    });
    mocks.taskCalendarEventsSelectEq.mockResolvedValueOnce({
      data: [
        {
          event_id: 'event-legacy',
          workspace_calendar_events: {
            id: 'event-legacy',
            ws_id,
          },
        },
      ],
      error: null,
    });

    const response = await POST(
      asNextRequest(
        new Request('http://localhost/api/v1/workspaces/ws-1/tasks/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskIds: [taskId],
            operation: {
              type: 'update_fields',
              updates: {
                deleted: true,
              },
            },
          }),
        })
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        successCount: 1,
        failCount: 0,
        succeededTaskIds: [taskId],
      })
    );

    expect(mocks.rpc).toHaveBeenCalledWith(
      'update_task_fields_with_actor',
      expect.objectContaining({
        p_task_id: taskId,
        p_actor_user_id: '11111111-1111-4111-8111-111111111111',
        p_task_updates: {
          deleted_at: '2026-04-09T10:00:00.000Z',
        },
      })
    );
    expect(mocks.workspaceCalendarEventsSelectEq).toHaveBeenCalledWith(
      'task_id',
      taskId
    );
    expect(mocks.taskCalendarEventsSelectEq).toHaveBeenCalledWith(
      'task_id',
      taskId
    );
    expect(mocks.taskCalendarEventsDeleteIn).toHaveBeenCalledWith(
      'event_id',
      expect.arrayContaining(['event-direct', 'event-legacy'])
    );
    expect(mocks.workspaceCalendarEventsDeleteIn).toHaveBeenCalledWith(
      'id',
      expect.arrayContaining(['event-direct', 'event-legacy'])
    );
    expect(mocks.taskCalendarEventsDeleteEq).toHaveBeenCalledWith(
      'task_id',
      taskId
    );
    expect(mocks.taskSchedulingSettingsDeleteEq).toHaveBeenCalledWith(
      'task_id',
      taskId
    );
  });

  it('returns move metadata for succeeded tasks in move_to_list', async () => {
    const { POST } = await import('./route.js');

    mocks.rpc.mockReset();
    mocks.rpc
      .mockResolvedValueOnce({ data: [{ id: 'ok-1' }], error: null })
      .mockResolvedValueOnce({ data: [{ id: 'ok-2' }], error: null });

    const response = await POST(
      asNextRequest(
        new Request('http://localhost/api/v1/workspaces/ws-1/tasks/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskIds: [
              '22222222-2222-4222-8222-222222222222',
              '33333333-3333-4333-8333-333333333333',
            ],
            operation: {
              type: 'move_to_list',
              listId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            },
          }),
        })
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        successCount: 2,
        failCount: 0,
        taskMetaById: {
          '22222222-2222-4222-8222-222222222222': expect.objectContaining({
            list_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            completed_at: null,
            closed_at: null,
          }),
          '33333333-3333-4333-8333-333333333333': expect.objectContaining({
            list_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            completed_at: null,
            closed_at: null,
          }),
        },
      })
    );

    expect(mocks.rpc).toHaveBeenCalledWith(
      'update_task_fields_with_actor',
      expect.objectContaining({
        p_task_updates: expect.objectContaining({
          list_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        }),
      })
    );
  });

  it('preserves completion timestamps for completion-to-completion moves and only updates on boundary transitions', async () => {
    const { POST } = await import('./route.js');

    // done -> closed should preserve historical completion timestamps
    mocks.taskListMaybeSingle.mockResolvedValueOnce({
      data: {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        status: 'closed',
        deleted: false,
        workspace_boards: {
          ws_id: '00000000-0000-0000-0000-000000000000',
        },
      },
      error: null,
    });
    mocks.tasksEq.mockResolvedValueOnce({
      data: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          list_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          completed: true,
          completed_at: '2026-01-01T00:00:00.000Z',
          closed_at: '2026-01-02T00:00:00.000Z',
          task_lists: {
            status: 'done',
            board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            workspace_boards: {
              ws_id: '00000000-0000-0000-0000-000000000000',
            },
          },
        },
      ],
      error: null,
    });
    mocks.rpc.mockReset();
    mocks.rpc.mockResolvedValueOnce({ data: [{ id: 'ok-1' }], error: null });

    const completionToCompletionResponse = await POST(
      asNextRequest(
        new Request('http://localhost/api/v1/workspaces/ws-1/tasks/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskIds: ['22222222-2222-4222-8222-222222222222'],
            operation: {
              type: 'move_to_list',
              listId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            },
          }),
        })
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(completionToCompletionResponse.status).toBe(200);
    await expect(completionToCompletionResponse.json()).resolves.toEqual(
      expect.objectContaining({
        successCount: 1,
        failCount: 0,
        taskMetaById: {
          '22222222-2222-4222-8222-222222222222': expect.objectContaining({
            list_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            completed_at: '2026-01-01T00:00:00.000Z',
            closed_at: '2026-01-02T00:00:00.000Z',
          }),
        },
      })
    );

    expect(mocks.rpc).toHaveBeenNthCalledWith(
      1,
      'update_task_fields_with_actor',
      expect.objectContaining({
        p_task_updates: expect.objectContaining({
          list_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          completed: true,
          completed_at: '2026-01-01T00:00:00.000Z',
          closed_at: '2026-01-02T00:00:00.000Z',
        }),
      })
    );

    // active -> done should stamp completion timestamps
    mocks.taskListMaybeSingle.mockResolvedValueOnce({
      data: {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        status: 'done',
        deleted: false,
        workspace_boards: {
          ws_id: '00000000-0000-0000-0000-000000000000',
        },
      },
      error: null,
    });
    mocks.tasksEq.mockResolvedValueOnce({
      data: [
        {
          id: '33333333-3333-4333-8333-333333333333',
          list_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          completed: false,
          completed_at: null,
          closed_at: null,
          task_lists: {
            status: 'active',
            board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            workspace_boards: {
              ws_id: '00000000-0000-0000-0000-000000000000',
            },
          },
        },
      ],
      error: null,
    });
    mocks.rpc.mockReset();
    mocks.rpc.mockResolvedValueOnce({ data: [{ id: 'ok-2' }], error: null });

    const enteringCompletionResponse = await POST(
      asNextRequest(
        new Request('http://localhost/api/v1/workspaces/ws-1/tasks/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskIds: ['33333333-3333-4333-8333-333333333333'],
            operation: {
              type: 'move_to_list',
              listId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
            },
          }),
        })
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(enteringCompletionResponse.status).toBe(200);
    await expect(enteringCompletionResponse.json()).resolves.toEqual(
      expect.objectContaining({
        taskMetaById: {
          '33333333-3333-4333-8333-333333333333': expect.objectContaining({
            list_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
            completed_at: '2026-04-09T10:00:00.000Z',
            closed_at: '2026-04-09T10:00:00.000Z',
          }),
        },
      })
    );

    expect(mocks.rpc).toHaveBeenNthCalledWith(
      1,
      'update_task_fields_with_actor',
      expect.objectContaining({
        p_task_updates: expect.objectContaining({
          list_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          completed: true,
          completed_at: '2026-04-09T10:00:00.000Z',
          closed_at: '2026-04-09T10:00:00.000Z',
        }),
      })
    );

    // active -> review should clear completion timestamps without closing the task
    mocks.taskListMaybeSingle.mockResolvedValueOnce({
      data: {
        id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
        board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        status: 'review',
        deleted: false,
        workspace_boards: {
          ws_id: '00000000-0000-0000-0000-000000000000',
        },
      },
      error: null,
    });
    mocks.tasksEq.mockResolvedValueOnce({
      data: [
        {
          id: '44444444-4444-4444-8444-444444444444',
          list_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          completed: false,
          completed_at: null,
          closed_at: null,
          task_lists: {
            status: 'active',
            board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            workspace_boards: {
              ws_id: '00000000-0000-0000-0000-000000000000',
            },
          },
        },
      ],
      error: null,
    });
    mocks.rpc.mockReset();
    mocks.rpc.mockResolvedValueOnce({
      data: [{ id: 'ok-review' }],
      error: null,
    });

    const enteringReviewResponse = await POST(
      asNextRequest(
        new Request('http://localhost/api/v1/workspaces/ws-1/tasks/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskIds: ['44444444-4444-4444-8444-444444444444'],
            operation: {
              type: 'move_to_list',
              listId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
            },
          }),
        })
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(enteringReviewResponse.status).toBe(200);
    await expect(enteringReviewResponse.json()).resolves.toEqual(
      expect.objectContaining({
        taskMetaById: {
          '44444444-4444-4444-8444-444444444444': expect.objectContaining({
            list_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
            completed_at: null,
            closed_at: null,
          }),
        },
      })
    );

    expect(mocks.rpc).toHaveBeenNthCalledWith(
      1,
      'update_task_fields_with_actor',
      expect.objectContaining({
        p_task_updates: expect.objectContaining({
          list_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          completed: false,
          completed_at: null,
          closed_at: null,
        }),
      })
    );

    // done -> active should clear completion timestamps
    mocks.taskListMaybeSingle.mockResolvedValueOnce({
      data: {
        id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        status: 'active',
        deleted: false,
        workspace_boards: {
          ws_id: '00000000-0000-0000-0000-000000000000',
        },
      },
      error: null,
    });
    mocks.tasksEq.mockResolvedValueOnce({
      data: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          list_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          completed: true,
          completed_at: '2026-01-01T00:00:00.000Z',
          closed_at: '2026-01-02T00:00:00.000Z',
          task_lists: {
            status: 'done',
            board_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            workspace_boards: {
              ws_id: '00000000-0000-0000-0000-000000000000',
            },
          },
        },
      ],
      error: null,
    });
    mocks.rpc.mockReset();
    mocks.rpc.mockResolvedValueOnce({ data: [{ id: 'ok-3' }], error: null });

    const exitingCompletionResponse = await POST(
      asNextRequest(
        new Request('http://localhost/api/v1/workspaces/ws-1/tasks/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskIds: ['22222222-2222-4222-8222-222222222222'],
            operation: {
              type: 'move_to_list',
              listId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            },
          }),
        })
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(exitingCompletionResponse.status).toBe(200);
    await expect(exitingCompletionResponse.json()).resolves.toEqual(
      expect.objectContaining({
        taskMetaById: {
          '22222222-2222-4222-8222-222222222222': expect.objectContaining({
            list_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
            completed_at: null,
            closed_at: null,
          }),
        },
      })
    );

    expect(mocks.rpc).toHaveBeenNthCalledWith(
      1,
      'update_task_fields_with_actor',
      expect.objectContaining({
        p_task_updates: expect.objectContaining({
          list_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          completed: false,
          completed_at: null,
          closed_at: null,
        }),
      })
    );
  });

  it('treats duplicate add_label writes as success', async () => {
    const { POST } = await import('./route.js');

    mocks.rpc.mockReset();
    mocks.rpc
      .mockResolvedValueOnce({
        data: null,
        error: { code: '23505', message: 'duplicate key value' },
      })
      .mockResolvedValueOnce({
        data: null,
        error: { code: '23505', message: 'duplicate key value' },
      });

    const response = await POST(
      asNextRequest(
        new Request('http://localhost/api/v1/workspaces/ws-1/tasks/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskIds: [
              '22222222-2222-4222-8222-222222222222',
              '33333333-3333-4333-8333-333333333333',
            ],
            operation: {
              type: 'add_label',
              labelId: '55555555-5555-4555-8555-555555555555',
            },
          }),
        })
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        successCount: 2,
        failCount: 0,
        failures: [],
      })
    );
    expect(mocks.rpc).toHaveBeenNthCalledWith(
      1,
      'add_task_label_with_actor',
      expect.any(Object)
    );
  });

  it('writes personal label overlays for accessible external tasks', async () => {
    const { POST } = await import('./route.js');

    const externalTaskId = '66666666-6666-4666-8666-666666666666';
    const sourceWorkspaceId = '77777777-7777-4777-8777-777777777777';

    mocks.rpc.mockReset();
    mocks.tasksEq.mockResolvedValueOnce({ data: [], error: null });
    mocks.externalTasksIs.mockResolvedValueOnce({
      data: [
        {
          id: externalTaskId,
          task_lists: {
            workspace_boards: {
              ws_id: sourceWorkspaceId,
            },
          },
        },
      ],
      error: null,
    });
    mocks.sourceWorkspaceMembersIn.mockResolvedValueOnce({
      data: [{ ws_id: sourceWorkspaceId }],
      error: null,
    });

    const response = await POST(
      asNextRequest(
        new Request('http://localhost/api/v1/workspaces/ws-1/tasks/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskIds: [externalTaskId],
            operation: {
              type: 'add_label',
              labelId: '55555555-5555-4555-8555-555555555555',
            },
          }),
        })
      ),
      {
        params: Promise.resolve({
          wsId: 'ws-1',
        }),
      }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        successCount: 1,
        failCount: 0,
        succeededTaskIds: [externalTaskId],
      })
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.taskUserOverridesUpsert).toHaveBeenCalledWith(
      {
        task_id: externalTaskId,
        user_id: '11111111-1111-4111-8111-111111111111',
      },
      expect.objectContaining({
        onConflict: 'task_id,user_id',
      })
    );
    expect(mocks.taskUserOverrideLabelsInsert).toHaveBeenCalledWith({
      task_id: externalTaskId,
      user_id: '11111111-1111-4111-8111-111111111111',
      label_id: '55555555-5555-4555-8555-555555555555',
    });
  });
});
