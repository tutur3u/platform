import type {
  TaskUserOverride,
  TaskWithRelations,
  UserBoardListOverride,
} from '@tuturuuu/types';
import {
  isPersonallyHidden,
  resolveEffectiveValues,
} from '@tuturuuu/utils/task-overrides';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { NextResponse } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import {
  resolveCoMemberDisplayNames,
  withCoMemberDisplayName,
} from '@/lib/co-member-display-names';
import { normalizeWorkspaceId } from '@/lib/workspace-helper';
import {
  canReadWorkspaceTasks,
  filterReadableTasks,
} from '@tuturuuu/utils/workspace-task-read-access';

const TASKS_APP_SESSION_AUTH = {
  targetApp: 'tasks',
} as const;

/** The most tasks that `include=later` returns; `totalLaterTasks` counts all. */
const LATER_TASKS_LIMIT = 200;

/** The most rows that `finishedSince` returns; `totalFinishedTasks` counts all. */
const FINISHED_TASKS_LIMIT = 1000;
const FINISHED_DAYS_LIMIT = 366;
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/** Null: not a time. A time further back than the limit becomes the limit. */
function readFinishedSince(value: string): number | null {
  const asked = UTC_TIME.test(value) ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(asked)) return null;
  return Math.max(asked, Date.now() - FINISHED_DAYS_LIMIT * 86_400_000);
}

/** The mapped rows carry it, but `TaskWithRelations` does not name it. */
type CompletionTime = { completed_at?: string | null };

/** Row shape returned by get_user_tasks_with_relations RPC */
interface RpcTaskRow {
  task_id: string;
  task_name: string | null;
  task_description: string | null;
  task_creator_id: string | null;
  task_list_id: string | null;
  task_start_date: string | null;
  task_end_date: string | null;
  task_priority: string | null;
  task_completed_at: string | null;
  task_closed_at: string | null;
  task_deleted_at: string | null;
  task_estimation_points: number | null;
  task_created_at: string | null;
  sched_total_duration: number | null;
  sched_is_splittable: boolean | null;
  sched_min_split_duration_minutes: number | null;
  sched_max_split_duration_minutes: number | null;
  sched_calendar_hours: string | null;
  sched_auto_schedule: boolean | null;
  override_self_managed: boolean | null;
  override_completed_at: string | null;
  override_priority_override: string | null;
  override_due_date_override: string | null;
  override_estimation_override: number | null;
  override_personally_unassigned: boolean | null;
  override_notes: string | null;
  override_personal_board_id: string | null;
  override_personal_list_id: string | null;
  override_personal_sort_key: number | null;
  override_personal_added_at: string | null;
  override_personal_placed_at: string | null;
  list_data: Record<string, unknown> | null;
  assignees_data: Array<{ user: Record<string, unknown> | null }>;
  labels_data: Array<{ label: Record<string, unknown> | null }>;
  projects_data: Array<{ project: Record<string, unknown> | null }>;
}

/** How many tasks `view=short` returns, and the most it may be asked for. */
const SHORT_LIMIT = { usual: 7, most: 20 };

/**
 * `view=short` is the short list for an overview. Null without a `view`: the
 * answer is then the full one, and a `limit` means nothing. The same goes for
 * `view=glance`: installed desktop apps send it, and their search and widgets
 * count on every open task.
 */
function readShort(params: URLSearchParams) {
  const views = params.getAll('view');
  if (views.length === 0) return null;
  if (views.length === 1 && views[0] === 'glance') return null;
  const limits = params.getAll('limit');
  const [limit = String(SHORT_LIMIT.usual)] = limits;
  const isValid =
    views.length === 1 &&
    views[0] === 'short' &&
    limits.length <= 1 &&
    /^[1-9]\d?$/.test(limit) &&
    Number(limit) <= SHORT_LIMIT.most;
  return isValid ? { limit: Number(limit) } : ('invalid' as const);
}

/**
 * Sample only the full answer's eligible rows. Compare instants so that equal
 * deadlines with different UTC offsets have the same rank. Home sends no time
 * zone, so the day ends at the same boundary as the full list.
 */
function shortSample(
  dated: TaskWithRelations[],
  undated: TaskWithRelations[],
  now: number,
  todayEnd: number,
  limit: number
) {
  type Entry = { task: TaskWithRelations; due: number };
  const today: Entry[] = [];
  const next: Entry[] = [];
  const late: Entry[] = [];
  for (const task of dated) {
    const due = Date.parse(task.end_date!);
    const group = due < now ? late : due <= todayEnd ? today : next;
    group.push({ task, due });
  }
  const byId = (a: Entry, b: Entry) => a.task.id.localeCompare(b.task.id);
  const nearest = (a: Entry, b: Entry) => a.due - b.due || byId(a, b);
  today.sort(nearest);
  next.sort(nearest);
  late.sort((a, b) => b.due - a.due || byId(a, b));

  // Take turns until the list is full (usually 3, 2, 2). Keep each group
  // together in the answer, with undated tasks filling any spare places.
  const groups = [today, next, late].map((rows) => ({ rows, take: 0 }));
  let left = limit;
  for (let round = 0; round < limit && left > 0; round++) {
    for (const group of groups) {
      if (left > 0 && group.take < group.rows.length) {
        group.take++;
        left--;
      }
    }
  }
  const chosen = groups.flatMap(({ rows, take }) =>
    rows.slice(0, take).map(({ task }) => task)
  );
  return chosen.concat(undated.slice(0, left));
}

/** What an overview shows of a task, and what opening or finishing it takes. */
function shortTask(task: TaskWithRelations) {
  const { list, overrides } = task;
  const board = list?.board;
  return {
    id: task.id,
    name: task.name,
    end_date: task.end_date ?? null,
    list_id: list?.id ?? null,
    board_id: board?.id ?? null,
    board_name: board?.name ?? null,
    workspace_id: board?.ws_id ?? null,
    workspace_name: board?.workspaces?.name ?? null,
    personal_board_id: overrides?.personal_board_id ?? null,
    personal_list_id: overrides?.personal_list_id ?? null,
  };
}

type AssigneeUser = {
  id?: string | null;
  display_name?: string | null;
};

function rowBoard(row: RpcTaskRow) {
  return (row.list_data as { board?: { id?: string; ws_id?: string } } | null)
    ?.board;
}

function rowWorkspaceId(row: RpcTaskRow) {
  return rowBoard(row)?.ws_id ?? null;
}

function rowAssigneeUsers(row: RpcTaskRow) {
  return (row.assignees_data ?? [])
    .map((entry) => entry.user as AssigneeUser | null)
    .filter((user): user is AssigneeUser => Boolean(user?.id));
}

/**
 * Assignee names per task workspace (D246): a co-member without a name is
 * shown by email only to members of the task's own workspace. Tasks span
 * workspaces here, so each workspace is resolved on its own.
 */
async function resolveAssigneeNamesByWorkspace(
  rows: RpcTaskRow[],
  viewerUserId: string
) {
  const usersByWorkspace = new Map<string, AssigneeUser[]>();
  for (const row of rows) {
    const wsId = rowWorkspaceId(row);
    if (!wsId) continue;
    const users = rowAssigneeUsers(row);
    if (users.length === 0) continue;
    usersByWorkspace.set(wsId, [
      ...(usersByWorkspace.get(wsId) ?? []),
      ...users,
    ]);
  }

  const namesByWorkspace = new Map<string, Map<string, string>>();
  if (usersByWorkspace.size === 0) return namesByWorkspace;

  const admin = await createAdminClient();
  await Promise.all(
    [...usersByWorkspace].map(async ([wsId, users]) => {
      namesByWorkspace.set(
        wsId,
        await resolveCoMemberDisplayNames({
          admin,
          wsId,
          viewerUserId,
          users: users.map((user) => ({
            id: user.id,
            display_name: user.display_name ?? null,
          })),
        })
      );
    })
  );
  return namesByWorkspace;
}

export const GET = withSessionAuth(
  async (req, { user, supabase }) => {
    try {
      const url = new URL(req.url);
      const wsId = url.searchParams.get('wsId');
      const isPersonal = url.searchParams.get('isPersonal') === 'true';
      const short = readShort(url.searchParams);
      if (short === 'invalid') {
        return NextResponse.json(
          { error: 'Invalid view or limit' },
          { status: 400 }
        );
      }

      const normalizedWsId =
        !isPersonal && wsId ? await normalizeWorkspaceId(wsId) : undefined;

      // An app-session caller runs as the service role, which the RPC's own
      // workspace check does not cover, so the scope is authorized here.
      const sbAdmin = await createAdminClient({ noCookie: true });
      if (
        normalizedWsId &&
        !(await canReadWorkspaceTasks(sbAdmin, user.id, normalizedWsId))
      ) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }

      // Parse optional server-side filter params
      const filterWsIds = url.searchParams.getAll('filterWsId');
      const filterBoardIds = url.searchParams.getAll('filterBoardId');
      const filterLabelIds = url.searchParams.getAll('filterLabelId');
      const filterProjectIds = url.searchParams.getAll('filterProjectId');
      const selfManagedOnly =
        url.searchParams.get('selfManagedOnly') === 'true';
      // Opt-in, so callers that do not ask get the same answer as before.
      const includeLater = url.searchParams.getAll('include').includes('later');
      const finishedParam = url.searchParams.get('finishedSince');
      const finishedSince =
        finishedParam === null ? undefined : readFinishedSince(finishedParam);
      if (finishedSince === null) {
        return NextResponse.json(
          { error: 'Invalid finishedSince' },
          { status: 400 }
        );
      }

      // Single consolidated RPC call: tasks + all relations
      const [rpcResult, boardListOverridesResult] = await Promise.all([
        supabase.rpc('get_user_tasks_with_relations', {
          p_user_id: user.id,
          p_ws_id: normalizedWsId,
          p_include_deleted: false,
          // Keep finished rows from using up the RPC row limit on Home.
          p_list_statuses: short
            ? ['not_started', 'active']
            : ['not_started', 'active', 'review', 'done'],
          p_exclude_personally_completed: false,
          p_exclude_personally_unassigned: false,
          p_filter_ws_ids: filterWsIds.length > 0 ? filterWsIds : undefined,
          p_filter_board_ids:
            filterBoardIds.length > 0 ? filterBoardIds : undefined,
          p_filter_label_ids:
            filterLabelIds.length > 0 ? filterLabelIds : undefined,
          p_filter_project_ids:
            filterProjectIds.length > 0 ? filterProjectIds : undefined,
          p_filter_self_managed_only: selfManagedOnly,
        }),
        supabase
          .from('user_board_list_overrides')
          .select('*')
          .eq('user_id', user.id),
      ]);

      if (rpcResult.error) {
        // 42501: the RPC denies a workspace scope the caller cannot read.
        if (rpcResult.error.code === '42501') {
          return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }
        console.error('Error fetching tasks:', rpcResult.error);
        return NextResponse.json(
          { error: 'Failed to fetch tasks' },
          { status: 500 }
        );
      }

      // A personal dashboard spans workspaces: keep the tasks the user may
      // read through the workspace or a share on the board. Labels and
      // projects belong to the workspace, so a board share leaves them out.
      const readableTasks = await filterReadableTasks(
        sbAdmin,
        user.id,
        (rpcResult.data ?? []) as RpcTaskRow[],
        rowBoard
      );
      const rpcTasks = readableTasks.map(({ access, row }) =>
        access === 'workspace'
          ? row
          : { ...row, labels_data: [], projects_data: [] }
      );
      if (rpcTasks.length === 0) {
        if (short) {
          return NextResponse.json({ tasks: [], totalActiveTasks: 0 });
        }
        return NextResponse.json({
          overdue: [],
          today: [],
          upcoming: [],
          totalActiveTasks: 0,
          ...(includeLater ? { later: [], totalLaterTasks: 0 } : {}),
          ...(finishedSince === undefined
            ? {}
            : {
                finished: [],
                totalFinishedTasks: 0,
                finishedSince: new Date(finishedSince).toISOString(),
              }),
        });
      }

      const boardListOverrides: UserBoardListOverride[] =
        (boardListOverridesResult.data as UserBoardListOverride[] | null) ?? [];

      const assigneeNames = await resolveAssigneeNamesByWorkspace(
        rpcTasks,
        user.id
      );

      // Map RPC results to TaskWithRelations shape
      const allTasksWithRelations = rpcTasks.map((row) => {
        const override: TaskUserOverride | null =
          row.override_self_managed != null
            ? {
                task_id: row.task_id,
                user_id: user.id,
                self_managed: row.override_self_managed,
                completed_at: row.override_completed_at,
                priority_override:
                  row.override_priority_override as TaskUserOverride['priority_override'],
                due_date_override: row.override_due_date_override,
                estimation_override: row.override_estimation_override,
                personally_unassigned:
                  row.override_personally_unassigned ?? false,
                notes: row.override_notes,
                personal_board_id: row.override_personal_board_id,
                personal_list_id: row.override_personal_list_id,
                personal_sort_key: row.override_personal_sort_key,
                personal_added_at: row.override_personal_added_at,
                personal_placed_at: row.override_personal_placed_at,
                created_at: '',
                updated_at: '',
              }
            : null;

        const scheduling =
          row.sched_total_duration != null ||
          row.sched_is_splittable != null ||
          row.sched_auto_schedule != null
            ? {
                total_duration: row.sched_total_duration ?? null,
                is_splittable: row.sched_is_splittable ?? null,
                min_split_duration_minutes:
                  row.sched_min_split_duration_minutes ?? null,
                max_split_duration_minutes:
                  row.sched_max_split_duration_minutes ?? null,
                calendar_hours: row.sched_calendar_hours ?? null,
                auto_schedule: row.sched_auto_schedule ?? null,
              }
            : {};

        const baseTask = {
          id: row.task_id,
          name: row.task_name ?? '',
          description: row.task_description,
          creator_id: row.task_creator_id,
          list_id: row.task_list_id,
          start_date: row.task_start_date,
          end_date: row.task_end_date,
          priority: row.task_priority,
          completed_at: row.task_completed_at,
          closed_at: row.task_closed_at,
          deleted_at: row.task_deleted_at,
          estimation_points: row.task_estimation_points,
          created_at: row.task_created_at,
          ...scheduling,
          list: row.list_data as TaskWithRelations['list'],
          assignees: (row.assignees_data ?? []).map((entry) => {
            const names = assigneeNames.get(rowWorkspaceId(row) ?? '');
            return entry.user && names
              ? {
                  ...entry,
                  user: withCoMemberDisplayName(
                    entry.user as AssigneeUser,
                    names
                  ),
                }
              : entry;
          }) as TaskWithRelations['assignees'],
          labels: (row.labels_data ?? []) as TaskWithRelations['labels'],
          projects: (row.projects_data ?? []) as TaskWithRelations['projects'],
          overrides: override,
        };

        return resolveEffectiveValues(baseTask, override);
      });

      // Separate active tasks from personally hidden ones
      const tasksWithRelations: typeof allTasksWithRelations = [];
      const personallyHiddenTasks: typeof allTasksWithRelations = [];

      for (const task of allTasksWithRelations) {
        const override = task.overrides ?? null;
        if (isPersonallyHidden(task, override, boardListOverrides)) {
          personallyHiddenTasks.push(task);
        } else {
          tasksWithRelations.push(task);
        }
      }

      // Categorize tasks
      const now = new Date().toISOString();
      const today = new Date();
      const todayStart = new Date(today.setHours(0, 0, 0, 0)).toISOString();
      const todayEnd = new Date(today.setHours(23, 59, 59, 999)).toISOString();
      const nextWeek = new Date();
      nextWeek.setDate(nextWeek.getDate() + 7);
      const nextWeekEnd = new Date(
        nextWeek.setHours(23, 59, 59, 999)
      ).toISOString();

      const overdue = tasksWithRelations
        .filter(
          (task) =>
            task.end_date &&
            task.end_date < now &&
            task.list?.status &&
            ['not_started', 'active'].includes(task.list.status)
        )
        .sort((a, b) => (a.end_date! > b.end_date! ? 1 : -1));

      const todayTasks = tasksWithRelations
        .filter(
          (task) =>
            task.end_date &&
            task.end_date >= todayStart &&
            task.end_date <= todayEnd &&
            task.end_date >= now &&
            task.list?.status &&
            ['not_started', 'active'].includes(task.list.status)
        )
        .sort((a, b) => (a.end_date! > b.end_date! ? 1 : -1));

      const upcomingWithDate = tasksWithRelations
        .filter(
          (task) =>
            task.end_date &&
            task.end_date > todayEnd &&
            task.end_date <= nextWeekEnd &&
            task.list?.status &&
            ['not_started', 'active'].includes(task.list.status)
        )
        .sort((a, b) => (a.end_date! > b.end_date! ? 1 : -1));

      // Open tasks due after the `upcoming` window. They stay out of `upcoming`
      // and `totalActiveTasks`, which keep their meaning.
      const laterTasks = includeLater
        ? tasksWithRelations
            .filter(
              (task) =>
                task.end_date &&
                task.end_date > nextWeekEnd &&
                task.list?.status &&
                ['not_started', 'active'].includes(task.list.status)
            )
            .sort((a, b) => (a.end_date! > b.end_date! ? 1 : -1))
        : [];

      const priorityOrder: Record<string, number> = {
        critical: 4,
        high: 3,
        normal: 2,
        low: 1,
      };

      const rank = (task: TaskWithRelations) =>
        priorityOrder[task.priority || 'normal'] || 0;
      const noDueDate = tasksWithRelations
        .filter(
          (task) =>
            !task.end_date &&
            task.list?.status &&
            ['not_started', 'active'].includes(task.list.status)
        )
        .sort((a, b) => {
          if (short && rank(a) === rank(b)) {
            return (
              (b.created_at ?? '').localeCompare(a.created_at ?? '') ||
              a.id.localeCompare(b.id)
            );
          }
          if (a.priority !== b.priority) {
            return (
              (priorityOrder[b.priority || 'normal'] || 0) -
              (priorityOrder[a.priority || 'normal'] || 0)
            );
          }
          return (a.created_at ?? '') > (b.created_at ?? '') ? -1 : 1;
        });

      const upcoming = [...upcomingWithDate, ...noDueDate];
      const totalActiveTasks =
        overdue.length + todayTasks.length + upcoming.length;

      if (short) {
        return NextResponse.json({
          tasks: shortSample(
            [...overdue, ...todayTasks, ...upcomingWithDate],
            noDueDate,
            Date.parse(now),
            Date.parse(todayEnd),
            short.limit
          ).map(shortTask),
          totalActiveTasks,
        });
      }

      // Completed tasks: list-level review/done + personally hidden (completed/unassigned)
      const listDoneTasks = tasksWithRelations.filter(
        (task) => task.list?.status === 'review' || task.list?.status === 'done'
      );
      const completedTasks = [...listDoneTasks, ...personallyHiddenTasks].sort(
        (a, b) => {
          const aDate = a.created_at || '';
          const bDate = b.created_at || '';
          return bDate > aDate ? 1 : -1;
        }
      );

      // When tasks were finished, newest first. `completed` is ordered by the
      // time of creation, so a caller cannot find these without reading it all.
      const finishedTasks =
        finishedSince === undefined
          ? []
          : completedTasks
              .flatMap((task: TaskWithRelations & CompletionTime) => {
                const at = task.completed_at ?? task.overrides?.completed_at;
                const time = at ? Date.parse(at) : Number.NaN;
                return time >= finishedSince ? [{ id: task.id, time }] : [];
              })
              .sort((a, b) => b.time - a.time);

      // Pagination for completed tasks
      const completedPage = parseInt(
        url.searchParams.get('completedPage') || '0',
        10
      );
      const completedLimit = parseInt(
        url.searchParams.get('completedLimit') || '20',
        10
      );
      const completedStart = completedPage * completedLimit;
      const paginatedCompleted = completedTasks.slice(
        completedStart,
        completedStart + completedLimit
      );
      const hasMoreCompleted =
        completedStart + completedLimit < completedTasks.length;

      return NextResponse.json({
        overdue,
        today: todayTasks,
        upcoming,
        completed: paginatedCompleted,
        totalActiveTasks,
        totalCompletedTasks: completedTasks.length,
        hasMoreCompleted,
        completedPage,
        ...(includeLater
          ? {
              later: laterTasks.slice(0, LATER_TASKS_LIMIT),
              totalLaterTasks: laterTasks.length,
            }
          : {}),
        ...(finishedSince === undefined
          ? {}
          : {
              finished: finishedTasks
                .slice(0, FINISHED_TASKS_LIMIT)
                .map(({ id, time }) => ({
                  id,
                  finished_at: new Date(time).toISOString(),
                })),
              totalFinishedTasks: finishedTasks.length,
              finishedSince: new Date(finishedSince).toISOString(),
            }),
      });
    } catch (error) {
      console.error('Error in /api/v1/users/me/tasks:', error);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }
  },
  {
    allowAppSessionAuth: TASKS_APP_SESSION_AUTH,
    cache: { maxAge: 5, swr: 10 },
  }
);
