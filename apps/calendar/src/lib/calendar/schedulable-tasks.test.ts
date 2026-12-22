import { describe, expect, it, vi } from 'vitest';
import { fetchSchedulableTasksForWorkspace } from './schedulable-tasks';

function createTasksQuery(data: unknown) {
  const query = {
    in: vi.fn().mockResolvedValue({ data, error: null }),
    select: vi.fn(() => query),
  };

  return query;
}

const USER_ID = '33333333-3333-4333-8333-333333333333';
const SOURCE_WS_ID = '22222222-2222-4222-8222-222222222222';
const FORMER_WS_ID = '77777777-7777-4777-8777-777777777777';

/** The access reads: two team workspaces, with a member row in one. */
function createAccessQuery(table: string) {
  const filters: Record<string, string> = {};
  const query: Record<string, unknown> = {
    eq: vi.fn((column: string, value: string) => {
      filters[column] = value;
      return query;
    }),
    maybeSingle: vi.fn(async () => ({
      data:
        table === 'workspaces'
          ? { personal: false, creator_id: 'someone-else' }
          : filters.ws_id === SOURCE_WS_ID && filters.user_id === USER_ID
            ? { user_id: USER_ID }
            : null,
      error: null,
    })),
    select: vi.fn(() => query),
  };

  return query;
}

/** The share reads: one live share on the board of `boardId`. */
function createSharesQuery(boardId: string) {
  const query: Record<string, unknown> = {
    eq: vi.fn(async (column: string, value: string) => ({
      data:
        column === 'shared_with_user_id' && value === USER_ID
          ? [{ board_id: boardId, permission: 'view' }]
          : [],
      error: null,
    })),
    in: vi.fn(() => query),
    is: vi.fn(() => query),
    select: vi.fn(() => query),
  };

  return query;
}

const isAccessTable = (table: string) =>
  table === 'workspaces' || table === 'workspace_members';

describe('fetchSchedulableTasksForWorkspace', () => {
  it('fetches full admin task rows only for access-filtered schedulable task IDs', async () => {
    const tasksQuery = createTasksQuery([
      {
        id: 'task-allowed',
        name: 'Allowed roadmap task',
        task_lists: {
          workspace_boards: {
            id: 'board-allowed',
            ws_id: SOURCE_WS_ID,
          },
        },
      },
    ]);
    const sbAdmin = {
      from: vi.fn((table: string) => {
        if (isAccessTable(table)) return createAccessQuery(table);
        if (table !== 'tasks') {
          throw new Error(`Unexpected table: ${table}`);
        }

        return tasksQuery;
      }),
      rpc: vi.fn().mockResolvedValue({
        data: [
          {
            sched_auto_schedule: true,
            sched_calendar_hours: 'work_hours',
            sched_is_splittable: true,
            sched_max_split_duration_minutes: 60,
            sched_min_split_duration_minutes: 15,
            sched_total_duration: 90,
            task_id: 'task-allowed',
            task_name: 'Allowed roadmap task',
          },
          {
            sched_auto_schedule: false,
            sched_calendar_hours: 'work_hours',
            sched_is_splittable: false,
            sched_max_split_duration_minutes: null,
            sched_min_split_duration_minutes: null,
            sched_total_duration: 90,
            task_id: 'task-disabled',
            task_name: 'Disabled task',
          },
          {
            sched_auto_schedule: true,
            sched_calendar_hours: 'work_hours',
            sched_is_splittable: false,
            sched_max_split_duration_minutes: null,
            sched_min_split_duration_minutes: null,
            sched_total_duration: 0,
            task_id: 'task-zero-duration',
            task_name: 'Zero duration task',
          },
        ],
        error: null,
      }),
    };

    const tasks = await fetchSchedulableTasksForWorkspace({
      isPersonalWorkspace: true,
      sbAdmin,
      userId: USER_ID,
      wsId: 'calendar-ws',
    });

    expect(sbAdmin.rpc).toHaveBeenCalledWith('get_user_tasks_with_relations', {
      p_exclude_personally_completed: false,
      p_exclude_personally_unassigned: false,
      p_filter_board_ids: undefined,
      p_filter_label_ids: undefined,
      p_filter_project_ids: undefined,
      p_filter_self_managed_only: false,
      p_filter_ws_ids: undefined,
      p_include_deleted: false,
      p_list_statuses: ['not_started', 'active', 'review', 'done'],
      p_user_id: USER_ID,
      p_ws_id: 'calendar-ws',
    });
    expect(sbAdmin.from).toHaveBeenCalledWith('tasks');
    expect(tasksQuery.in).toHaveBeenCalledWith('id', ['task-allowed']);
    expect(tasks).toEqual([
      {
        auto_schedule: true,
        calendar_hours: 'work_hours',
        id: 'task-allowed',
        is_splittable: true,
        max_split_duration_minutes: 60,
        min_split_duration_minutes: 15,
        name: 'Allowed roadmap task',
        total_duration: 90,
        ws_id: SOURCE_WS_ID,
      },
    ]);
  });

  it('does not fetch full admin task rows when the access RPC returns no schedulable tasks', async () => {
    const sbAdmin = {
      from: vi.fn(),
      rpc: vi.fn().mockResolvedValue({
        data: [],
        error: null,
      }),
    };

    const tasks = await fetchSchedulableTasksForWorkspace({
      isPersonalWorkspace: false,
      sbAdmin,
      userId: USER_ID,
      wsId: 'workspace-ws',
    });

    expect(tasks).toEqual([]);
    expect(sbAdmin.from).not.toHaveBeenCalled();
  });

  it('returns tasks of current workspaces and shared boards only', async () => {
    const scheduled = (id: string) => ({
      sched_auto_schedule: true,
      sched_total_duration: 90,
      task_id: id,
      task_name: id,
    });
    const task = (id: string, wsId: string) => ({
      id,
      name: id,
      task_lists: { workspace_boards: { id: `board-${id}`, ws_id: wsId } },
    });
    const tasksQuery = createTasksQuery([
      task('task-current', SOURCE_WS_ID),
      task('task-former', FORMER_WS_ID),
      task('task-shared', FORMER_WS_ID),
    ]);
    const sbAdmin = {
      auth: {
        admin: {
          getUserById: vi.fn().mockResolvedValue({
            data: { user: { id: USER_ID } },
            error: null,
          }),
        },
      },
      from: vi.fn((table: string) => {
        if (table === 'task_board_shares') {
          return createSharesQuery('board-task-shared');
        }
        return isAccessTable(table) ? createAccessQuery(table) : tasksQuery;
      }),
      rpc: vi.fn().mockResolvedValue({
        data: [
          scheduled('task-current'),
          scheduled('task-former'),
          scheduled('task-shared'),
        ],
        error: null,
      }),
    };

    const tasks = await fetchSchedulableTasksForWorkspace({
      isPersonalWorkspace: true,
      sbAdmin,
      userId: USER_ID,
      wsId: 'calendar-ws',
    });

    expect(tasks.map((item) => item.id)).toEqual([
      'task-current',
      'task-shared',
    ]);
  });
});
