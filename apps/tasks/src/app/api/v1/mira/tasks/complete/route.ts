/**
 * Mira Task Complete API
 * POST /api/v1/mira/tasks/complete - Complete a task and award XP
 */

import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { requireTaskEditAccess } from '@tuturuuu/tasks-api/server/tasks/task-edit-policy';
import { isArchivedTaskList } from '@tuturuuu/tasks-api/server/tasks/task-policy-rules';
import { runTaskUpdateRpc } from '@tuturuuu/tasks-api/server/tasks/require-active-rpc';
import type { TaskActorRpcArgs } from '@tuturuuu/types/db';
import { loadTaskBoardReadAccess } from '@tuturuuu/utils/workspace-task-read-access';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';

const completeTaskSchema = z.object({
  task_id: z.guid(),
});

// XP calculation constants
const BASE_TASK_XP = 10;
const OVERDUE_BONUS_XP = 5;

const PRIORITY_MULTIPLIERS: Record<string, number> = {
  critical: 2.0,
  high: 1.5,
  normal: 1.0,
  low: 0.75,
};

function calculateTaskXp(priority: string, isOverdue: boolean): number {
  const multiplier = PRIORITY_MULTIPLIERS[priority] ?? 1.0;
  let xp = Math.ceil(BASE_TASK_XP * multiplier);

  if (isOverdue) {
    xp += OVERDUE_BONUS_XP;
  }

  return xp;
}

interface RpcTask {
  task_id: string;
  task_name: string;
  task_description: string | null;
  task_priority: string;
  task_end_date: string | null;
  task_list_id: string | null;
}

interface TaskList {
  id: string;
  name: string;
  status: string;
  board: {
    id: string;
    name: string;
    ws_id: string;
  } | null;
}

export async function POST(request: Request) {
  try {
    let supabase = await createClient();
    const { user, supabase: sessionSupabase } =
      await resolveAuthenticatedSessionUser(supabase);
    if (sessionSupabase) supabase = sessionSupabase;

    if (!user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Parse and validate request body
    const body = await request.json();
    const parsed = completeTaskSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid request data', details: parsed.error.issues },
        { status: 400 }
      );
    }

    const { task_id } = parsed.data;

    // Check if user has access to this task (via assignment or workspace membership)
    const { data: accessibleTasks } = await supabase.rpc(
      'get_user_accessible_tasks',
      {
        p_user_id: user.id,
        p_ws_id: undefined,
        p_include_deleted: false,
        p_list_statuses: ['not_started', 'active'],
      }
    );

    const taskFromRpc = ((accessibleTasks as RpcTask[]) || []).find(
      (t) => t.task_id === task_id
    );

    // The list and its board give the workspace the task belongs to. The admin
    // client resolves it, so the check does not depend on row-level security.
    const sbAdmin = await createAdminClient({ noCookie: true });
    let listInfo: TaskList | null = null;
    if (taskFromRpc?.task_list_id) {
      const { data: listData, error: listError } = await sbAdmin
        .from('task_lists')
        .select(
          `
          id,
          name,
          status,
          board:workspace_boards!inner(
            id,
            name,
            ws_id
          )
        `
        )
        .eq('id', taskFromRpc.task_list_id)
        .maybeSingle();
      if (listError) throw listError;
      listInfo = listData as unknown as TaskList | null;
    }

    // The task is listed for the user while they can read its workspace or
    // hold a share on its board.
    const board = listInfo?.board;
    const access = board
      ? (await loadTaskBoardReadAccess(sbAdmin, user.id, [board])).get(board.id)
      : undefined;
    if (!taskFromRpc || !board || !access) {
      return NextResponse.json(
        { error: 'Task not found or you do not have access' },
        { status: 404 }
      );
    }

    // On a shared board, completing a task needs an `edit` share.
    if (access === 'view') {
      return NextResponse.json(
        { error: 'You do not have permission to complete this task' },
        { status: 403 }
      );
    }

    // Completing is an edit, so it follows the edit policy of the task update.
    const editAccess = await requireTaskEditAccess({
      boardId: board.id,
      sbAdmin,
      supabase,
      user,
      wsId: board.ws_id,
    });
    if ('error' in editAccess) return editAccess.error;

    // Find a "done" or "closed" list to move the task to. Access is settled
    // above, so the reads and the write below use the admin client.
    const { data: boardLists, error: boardListsError } = await sbAdmin
      .from('task_lists')
      .select('id, status, position, archived, deleted')
      .eq('board_id', board.id)
      .eq('deleted', false)
      .order('position');
    if (boardListsError) throw boardListsError;

    // An archived list accepts no tasks.
    const openLists = (boardLists ?? []).filter((l) => !isArchivedTaskList(l));
    const doneList = openLists.find((l) => l.status === 'done');
    const closedList = openLists.find((l) => l.status === 'closed');
    const doneListId = doneList?.id || closedList?.id || null;

    // Calculate XP based on priority and whether it was overdue
    const isOverdue =
      taskFromRpc.task_end_date &&
      new Date(taskFromRpc.task_end_date) < new Date();
    const xpEarned = calculateTaskXp(
      taskFromRpc.task_priority || 'normal',
      !!isOverdue
    );

    // Move the task to the done list; the database trigger then sets
    // completed_at or closed_at. A board without such a list keeps the task in
    // place and gets completed_at. The RPC records the user in task history.
    const now = new Date().toISOString();
    const updatePayload: TaskActorRpcArgs<'update_task_fields_with_actor'> = {
      p_task_id: task_id,
      p_task_updates:
        doneListId && doneListId !== taskFromRpc.task_list_id
          ? { list_id: doneListId }
          : { completed_at: now },
      p_actor_user_id: user.id,
    };
    const { data: updatedTask, error: updateError } = await runTaskUpdateRpc(
      updatePayload,
      true,
      (args) => sbAdmin.rpc('update_task_fields_with_actor', args).maybeSingle()
    );

    if (updateError) {
      console.error('Error completing task:', updateError);
      return NextResponse.json(
        { error: 'Failed to complete task' },
        { status: 500 }
      );
    }
    if (!updatedTask) {
      return NextResponse.json(
        { error: 'Task not found or you do not have access' },
        { status: 404 }
      );
    }

    // Get current pet state for level comparison
    const { data: beforePet } = await supabase
      .from('mira_pets')
      .select('level')
      .eq('user_id', user.id)
      .single();

    const beforeLevel = beforePet?.level || 1;

    // Award XP using database function
    const { data: pet, error: xpError } = await supabase.rpc('award_mira_xp', {
      p_user_id: user.id,
      p_xp: xpEarned,
      p_source: 'task_completion',
    });

    if (xpError) {
      console.error('Error awarding XP:', xpError);
      // Task is completed, but XP failed - log but don't fail the request
    }

    // Update daily stats for tasks_completed
    const today = now.split('T')[0] ?? '';
    const { data: existingStats } = await supabase
      .from('mira_daily_stats')
      .select('id, tasks_completed')
      .eq('user_id', user.id)
      .eq('date', today)
      .maybeSingle();

    if (existingStats) {
      await supabase
        .from('mira_daily_stats')
        .update({
          tasks_completed: (existingStats.tasks_completed || 0) + 1,
          updated_at: now,
        })
        .eq('id', existingStats.id);
    } else {
      await supabase.from('mira_daily_stats').insert({
        user_id: user.id,
        date: today,
        tasks_completed: 1,
      });
    }

    const leveledUp = pet && pet.level > beforeLevel;

    return NextResponse.json({
      task: {
        id: task_id,
        name: taskFromRpc.task_name,
        description: taskFromRpc.task_description,
        priority: taskFromRpc.task_priority || 'normal',
        end_date: taskFromRpc.task_end_date,
        list_id: taskFromRpc.task_list_id,
        list_name: listInfo?.name ?? null,
        board_id: board.id,
        board_name: board.name,
        ws_id: board.ws_id,
      },
      pet: pet || null,
      xp_earned: xpEarned,
      leveled_up: !!leveledUp,
      ...(leveledUp && { new_level: pet?.level }),
    });
  } catch (error) {
    console.error(
      'Unexpected error in POST /api/v1/mira/tasks/complete:',
      error
    );
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
