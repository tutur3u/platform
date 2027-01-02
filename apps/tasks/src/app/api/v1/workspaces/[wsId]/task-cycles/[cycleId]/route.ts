import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  currentCycleLink,
  isWorkspaceCycle,
} from '@tuturuuu/tasks-ui/tu-do/cycles/task-cycles-page-model';
import {
  MAX_MEDIUM_TEXT_LENGTH,
  MAX_NAME_LENGTH,
} from '@tuturuuu/utils/constants';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';
import { isSprintSchemaUnavailable } from '../../task-boards/[boardId]/sprints/_lib';
import { requireCycleManager } from '../_access';

type CycleTaskWithLinks = {
  task_id: string;
  task: {
    cycle_links:
      | {
          cycle_id: string;
          created_at: string | null;
          cycle: { board_id?: string | null; deleted: boolean | null } | null;
        }[]
      | null;
  } | null;
};

/**
 * Tasks whose current (newest live workspace-cycle) link is this cycle. A
 * deleted cycle reports all its rows, as in the cycle list. `cycle:*` keeps
 * the select valid before the sprint migration adds board_id.
 */
function countTasksCurrentlyInCycle(
  cycle: { id: string; deleted?: boolean | null },
  links: CycleTaskWithLinks[] | null
) {
  if (cycle.deleted === true) return links?.length ?? 0;
  return (links ?? []).filter(
    (link) =>
      currentCycleLink(
        (link.task?.cycle_links ?? []).filter(
          (other) => !other.cycle || isWorkspaceCycle(other.cycle)
        )
      )?.cycle_id === cycle.id
  ).length;
}

const cycleStatusSchema = z.enum([
  'planned',
  'active',
  'completed',
  'cancelled',
]);

const updateCycleSchema = z.object({
  name: z.string().min(1, 'Cycle name is required').max(MAX_NAME_LENGTH),
  description: z.string().max(MAX_MEDIUM_TEXT_LENGTH).optional(),
  status: cycleStatusSchema,
  start_date: z
    .string()
    .optional()
    .nullable()
    .transform((val) => (val?.trim() ? val : null)),
  end_date: z
    .string()
    .optional()
    .nullable()
    .transform((val) => (val?.trim() ? val : null)),
});

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ wsId: string; cycleId: string }> }
) {
  try {
    const { wsId, cycleId } = await params;
    const {
      supabase,
      user,
      authError: userError,
    } = await resolveAuthenticatedSessionUser();

    if (userError || !user || !supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const membership = await verifyWorkspaceMembershipType({
      wsId: wsId,
      userId: user.id,
      supabase: supabase,
    });

    if (membership.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { error: 'Failed to verify workspace access' },
        { status: 500 }
      );
    }

    if (!membership.ok) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const permissionError = await requireCycleManager(wsId, user);
    if (permissionError) return permissionError;

    const body = await request.json();
    const parsed = updateCycleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed?.error.message || 'Invalid input' },
        { status: 400 }
      );
    }
    const { name, description, status, start_date, end_date } = parsed.data;

    const sbAdmin = await createAdminClient();

    // Board sprints change only through the sprint routes, which check board
    // access and keep start/end consistent. Before the sprint migration lands
    // there is no board_id column and every cycle is a workspace cycle.
    const updateCycle = (scopedToWorkspaceCycles: boolean) => {
      const query = sbAdmin
        .from('task_cycles')
        .update({
          name,
          description: description || null,
          status,
          start_date: start_date ? start_date : null,
          end_date: end_date ? end_date : null,
        })
        .eq('id', cycleId)
        .eq('ws_id', wsId);
      return (scopedToWorkspaceCycles ? query.is('board_id', null) : query)
        .select(
          `
          *,
          creator:users!task_cycles_creator_id_fkey(
            id,
            display_name,
            avatar_url
          ),
          task_cycle_tasks(
            task_id,
            task:tasks(
              cycle_links:task_cycle_tasks(
                cycle_id,
                created_at,
                cycle:task_cycles(*)
              )
            )
          )
        `
        )
        .maybeSingle();
    };
    let result = await updateCycle(true);
    if (isSprintSchemaUnavailable(result.error))
      result = await updateCycle(false);
    const { data: updatedCycle, error } = result;

    if (!error && !updatedCycle) {
      return NextResponse.json({ error: 'Cycle not found' }, { status: 404 });
    }

    if (error || !updatedCycle) {
      console.error('Error updating cycle:', error);
      return NextResponse.json(
        { error: 'Failed to update cycle' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      id: updatedCycle.id,
      name: updatedCycle.name,
      description: updatedCycle.description,
      status: updatedCycle.status,
      start_date: updatedCycle.start_date,
      end_date: updatedCycle.end_date,
      created_at: updatedCycle.created_at,
      creator: updatedCycle.creator,
      tasksCount: countTasksCurrentlyInCycle(
        updatedCycle,
        updatedCycle.task_cycle_tasks as unknown as CycleTaskWithLinks[] | null
      ),
    });
  } catch (error) {
    console.error(
      'Error in PUT /api/v1/workspaces/[wsId]/task-cycles/[cycleId]:',
      error
    );
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ wsId: string; cycleId: string }> }
) {
  try {
    const { wsId, cycleId } = await params;
    const {
      supabase,
      user,
      authError: userError,
    } = await resolveAuthenticatedSessionUser();

    if (userError || !user || !supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const membership = await verifyWorkspaceMembershipType({
      wsId,
      userId: user.id,
      supabase,
    });

    if (membership.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { error: 'Failed to verify workspace access' },
        { status: 500 }
      );
    }

    if (!membership.ok) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const permissionError = await requireCycleManager(wsId, user);
    if (permissionError) return permissionError;

    const sbAdmin = await createAdminClient();

    // Board sprints are never deleted here; see the sprint routes and PUT.
    const deleteCycle = (scopedToWorkspaceCycles: boolean) => {
      const query = sbAdmin
        .from('task_cycles')
        .delete()
        .eq('id', cycleId)
        .eq('ws_id', wsId);
      return (
        scopedToWorkspaceCycles ? query.is('board_id', null) : query
      ).select('id');
    };
    let result = await deleteCycle(true);
    if (isSprintSchemaUnavailable(result.error))
      result = await deleteCycle(false);
    const { data: deleted, error } = result;

    if (!error && !deleted?.length) {
      return NextResponse.json({ error: 'Cycle not found' }, { status: 404 });
    }

    if (error) {
      console.error('Error deleting cycle:', error);
      return NextResponse.json(
        { error: 'Failed to delete cycle' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(
      'Error in DELETE /api/v1/workspaces/[wsId]/task-cycles/[cycleId]:',
      error
    );
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
