import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { taskCapacityViolationResponse } from '@tuturuuu/tasks-api/server/capacity-response';
import {
  requireTaskEditAccess,
  taskMoveTargetError,
} from '@tuturuuu/tasks-api/server/tasks/task-edit-policy';
import { runTaskUpdateRpc } from '@tuturuuu/tasks-api/server/tasks/require-active-rpc';
import type { Database } from '@tuturuuu/types';
import type { TaskActorRpcArgs } from '@tuturuuu/types/db';
import {
  isTaskBoardCompletedStatus,
  isTaskBoardResolvedStatus,
  isTaskBoardTerminalStatus,
} from '@tuturuuu/utils/task-list-status';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';

const paramsSchema = z.object({
  wsId: z.string().min(1),
  taskId: z.uuid(),
});

const moveTaskSchema = z.object({
  list_id: z.uuid(),
  target_board_id: z.uuid().optional(),
});

type TaskMoveRow = {
  id: string;
  display_number: number | null;
  name: string;
  description: string | null;
  priority: Database['public']['Enums']['task_priority'] | null;
  completed: boolean | null;
  completed_at: string | null;
  start_date: string | null;
  end_date: string | null;
  estimation_points: number | null;
  created_at: string;
  sort_key: number | null;
  closed_at: string | null;
  deleted_at: string | null;
  list_id: string;
  task_lists: {
    id: string;
    name: string;
    status: string | null;
    board_id: string;
    workspace_boards: {
      id: string;
      name: string;
      ws_id: string;
    } | null;
  } | null;
  assignees: Array<{
    id: string | null;
    display_name: string | null;
    avatar_url: string | null;
  } | null> | null;
  labels: Array<{
    id: string | null;
    name: string | null;
    color: string | null;
    created_at: string | null;
  } | null> | null;
  projects: Array<{
    ticket_key?: string;
    ticket_number?: number;
    created_at?: string;
    id: string | null;
    name: string | null;
    status: string | null;
  } | null> | null;
};

async function requireWorkspaceTaskAccess(
  request: Request,
  rawParams: unknown
) {
  const { wsId: rawWsId, taskId } = paramsSchema.parse(rawParams);
  const { user, authError, supabase } =
    await resolveAuthenticatedSessionUser(request);

  if (authError || !user || !supabase) {
    return {
      error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }

  const wsId = await normalizeWorkspaceId(rawWsId, supabase);

  const memberCheck = await verifyWorkspaceMembershipType({
    wsId: wsId,
    userId: user.id,
    supabase: supabase,
  });

  if (memberCheck.error === 'membership_lookup_failed') {
    return {
      error: NextResponse.json(
        { error: 'Failed to verify workspace membership' },
        { status: 500 }
      ),
    };
  }

  if (!memberCheck.ok) {
    return {
      error: NextResponse.json(
        { error: 'Workspace access denied' },
        { status: 403 }
      ),
    };
  }

  return { supabase, taskId, user, wsId };
}

function normalizeTask(task: TaskMoveRow) {
  return {
    id: task.id,
    display_number: task.display_number,
    name: task.name,
    description: task.description,
    priority: task.priority,
    completed: task.completed ?? false,
    completed_at: task.completed_at,
    start_date: task.start_date,
    end_date: task.end_date,
    estimation_points: task.estimation_points,
    created_at: task.created_at,
    sort_key: task.sort_key,
    closed_at: task.closed_at,
    deleted_at: task.deleted_at,
    list_id: task.list_id,
    board_id: task.task_lists?.board_id ?? null,
    board_name: task.task_lists?.workspace_boards?.name ?? null,
    list_name: task.task_lists?.name ?? null,
    list_status: task.task_lists?.status ?? null,
    assignees: (task.assignees ?? []).flatMap((assignee) => {
      if (!assignee?.id) return [];
      return [
        {
          id: assignee.id,
          display_name: assignee.display_name,
          avatar_url: assignee.avatar_url,
        },
      ];
    }),
    labels: (task.labels ?? []).flatMap((label) => {
      if (!label?.id || !label.name || !label.color || !label.created_at) {
        return [];
      }

      return [
        {
          id: label.id,
          name: label.name,
          color: label.color,
          created_at: label.created_at,
        },
      ];
    }),
    projects: (task.projects ?? []).flatMap((project) => {
      if (!project?.id || !project.name) return [];
      return [
        {
          id: project.id,
          ticket_key: project.ticket_key,
          ticket_number: project.ticket_number,
          created_at: project.created_at,
          name: project.name,
          status: project.status,
        },
      ];
    }),
    is_personal_external: false,
    is_personal_external_default: false,
  };
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ wsId: string; taskId: string }> }
) {
  try {
    const access = await requireWorkspaceTaskAccess(request, await params);
    if ('error' in access) return access.error;

    const { supabase, taskId, user, wsId } = access;
    const body = moveTaskSchema.parse(await request.json());
    const sbAdmin = await createAdminClient();

    const { data: currentTask, error: taskError } = await sbAdmin
      .from('tasks')
      .select(
        `
        id,
        list_id,
        completed,
        completed_at,
        closed_at,
        task_lists!inner(
          status,
          board_id,
          workspace_boards!inner(ws_id)
        )
      `
      )
      .eq('id', taskId)
      .is('deleted_at', null)
      .maybeSingle();

    if (taskError) {
      return NextResponse.json(
        { error: 'Failed to load task' },
        { status: 500 }
      );
    }

    if (
      !currentTask ||
      currentTask.task_lists?.workspace_boards?.ws_id !== wsId
    ) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    }

    const editAccess = await requireTaskEditAccess({
      boardId: currentTask.task_lists.board_id,
      sbAdmin,
      supabase,
      user,
      wsId,
    });
    if ('error' in editAccess) return editAccess.error;

    const { data: targetList, error: targetListError } = await sbAdmin
      .from('task_lists')
      .select(
        `
        id,
        board_id,
        status,
        archived,
        deleted,
        workspace_boards!inner(ws_id)
      `
      )
      .eq('id', body.list_id)
      .maybeSingle();

    if (targetListError) {
      return NextResponse.json(
        { error: 'Failed to load target list' },
        { status: 500 }
      );
    }

    if (!targetList || targetList.workspace_boards?.ws_id !== wsId) {
      return NextResponse.json(
        { error: 'Target list not found' },
        { status: 404 }
      );
    }

    const moveError = taskMoveTargetError({
      access: editAccess.access,
      sourceBoardId: currentTask.task_lists.board_id,
      targetList,
    });
    if (moveError) return moveError;

    if (body.target_board_id && targetList.board_id !== body.target_board_id) {
      return NextResponse.json(
        { error: 'Target list does not belong to target board' },
        { status: 400 }
      );
    }

    const sourceBoardId = currentTask.task_lists.board_id;
    const targetBoardId = targetList.board_id;
    const movedToDifferentBoard = targetBoardId !== sourceBoardId;
    const sourceListStatus = currentTask.task_lists.status;
    const targetListStatus = targetList.status;
    const currentlyArchived = !!currentTask.closed_at;
    const isSourceResolvedList = isTaskBoardResolvedStatus(sourceListStatus);
    const isTargetResolvedList = isTaskBoardResolvedStatus(targetListStatus);
    const isSourceCompletedList = isTaskBoardCompletedStatus(sourceListStatus);
    const isTargetCompletedList = isTaskBoardCompletedStatus(targetListStatus);
    const isSourceTerminalList = isTaskBoardTerminalStatus(sourceListStatus);
    const isTargetTerminalList = isTaskBoardTerminalStatus(targetListStatus);
    const completionTimestamp = new Date().toISOString();

    let closedAt: string | null;
    if (!isSourceTerminalList && isTargetTerminalList) {
      closedAt = completionTimestamp;
    } else if (
      targetListStatus === 'review' ||
      (isSourceTerminalList && !isTargetTerminalList)
    ) {
      closedAt = null;
    } else {
      closedAt = currentlyArchived ? currentTask.closed_at : null;
    }

    let completed: boolean | null;
    let completedAt: string | null;

    if (targetListStatus === 'review') {
      completed = false;
      completedAt = null;
    } else if (!isSourceResolvedList && isTargetResolvedList) {
      completed = true;
      completedAt = isTargetCompletedList
        ? completionTimestamp
        : currentTask.completed_at;
    } else if (isSourceResolvedList && !isTargetResolvedList) {
      completed = false;
      completedAt = null;
    } else {
      completed = isTargetResolvedList
        ? true
        : (currentTask.completed ?? false);
      completedAt =
        isTargetCompletedList &&
        !isSourceCompletedList &&
        !currentTask.completed_at
          ? completionTimestamp
          : currentTask.completed_at;
    }

    const moveUpdates = {
      list_id: body.list_id,
      closed_at: closedAt,
      completed,
      completed_at: completedAt,
    };

    // The RPC records task history for the acting user, and the display-number
    // trigger renumbers cross-board moves.
    const movePayload: TaskActorRpcArgs<'update_task_fields_with_actor'> = {
      p_task_id: taskId,
      p_task_updates: moveUpdates,
      p_actor_user_id: user.id,
    };

    const { data: updatedTask, error: updateError } = await runTaskUpdateRpc(
      movePayload,
      true,
      (args) =>
        sbAdmin.rpc('update_task_fields_with_actor', args).maybeSingle(),
      // Until migrations 20261201030000 and 20261201030100 apply, the RPC has
      // no trashed-task check and the trigger keeps the source board's number,
      // so the move writes the row directly: it clears the number on a
      // cross-board move and filters out trashed tasks.
      () =>
        sbAdmin
          .from('tasks')
          .update({
            ...moveUpdates,
            ...(movedToDifferentBoard ? { display_number: null } : {}),
          })
          .eq('id', taskId)
          .is('deleted_at', null)
          .select('id, list_id')
          .maybeSingle()
    );

    if (updateError) {
      const capacityResponse = taskCapacityViolationResponse(updateError);
      if (capacityResponse) return capacityResponse;
      return NextResponse.json(
        { error: 'Failed to move task' },
        { status: 500 }
      );
    }

    // No row means the task was trashed or deleted after it was read.
    if (!updatedTask || updatedTask.list_id !== body.list_id) {
      return NextResponse.json({ error: 'Task not found' }, { status: 404 });
    }

    const { data: reloadedTask, error: updatedTaskError } = await sbAdmin
      .from('tasks')
      .select(
        `
        id,
        display_number,
        name,
        description,
        priority,
        completed,
        completed_at,
        start_date,
        end_date,
        estimation_points,
        created_at,
        sort_key,
        closed_at,
        deleted_at,
        list_id,
        task_lists!inner(
          id,
          name,
          status,
          board_id,
          workspace_boards!inner(
            id,
            name,
            ws_id
          )
        ),
        assignees:task_assignees(
          users(id, display_name, avatar_url)
        ),
        labels:task_labels(
          workspace_task_labels(id, name, color, created_at)
        ),
        projects:task_project_tasks(
          ticket_number,
          created_at,
          task_projects(id, name, status, ticket_key)
        )
      `
      )
      .eq('id', taskId)
      .maybeSingle();

    if (updatedTaskError) {
      return NextResponse.json(
        { error: 'Failed to load moved task' },
        { status: 500 }
      );
    }

    if (!reloadedTask) {
      return NextResponse.json(
        { error: 'Task not found after move' },
        { status: 404 }
      );
    }

    const rawTask = reloadedTask as unknown as {
      assignees?: Array<{
        users?: TaskMoveRow['assignees'] extends Array<infer U> ? U : never;
      }>;
      labels?: Array<{
        workspace_task_labels?: TaskMoveRow['labels'] extends Array<infer U>
          ? U
          : never;
      }>;
      projects?: Array<{
        ticket_number?: number;
        created_at?: string;
        task_projects?: NonNullable<TaskMoveRow['projects']>[number];
      }>;
    } & Omit<TaskMoveRow, 'assignees' | 'labels' | 'projects'>;

    const normalizedTask = normalizeTask({
      ...rawTask,
      assignees: (rawTask.assignees ?? []).map((entry) => entry.users ?? null),
      labels: (rawTask.labels ?? []).map(
        (entry) => entry.workspace_task_labels ?? null
      ),
      projects: (rawTask.projects ?? []).map((entry) =>
        entry.task_projects
          ? {
              ...entry.task_projects,
              ticket_number: entry.ticket_number,
              created_at: entry.created_at,
            }
          : null
      ),
    } as TaskMoveRow);

    return NextResponse.json({
      task: normalizedTask,
      movedToDifferentBoard,
      sourceBoardId,
      targetBoardId,
    });
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return NextResponse.json(
        { error: 'Invalid request data' },
        { status: 400 }
      );
    }

    console.error('Error moving task:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
