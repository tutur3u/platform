import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getVerifiedAuthUser } from '@tuturuuu/supabase/next/user';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { connection, type NextRequest, NextResponse } from 'next/server';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';
import {
  DAY_PLAN_LIST_STATUSES,
  DAY_PLAN_ROW_LIMIT,
  DAY_PLAN_TASK_SELECT,
  type DayPlanSourceTask,
  shapeDayPlanItems,
} from '@/lib/roadmap-day-plan';
import { canReadDayPlan } from '@/lib/roadmap-day-plan-access';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'cache-control': 'private, no-store' },
  });
}

/**
 * The Roadmap Day plan for Tuturuuu staff: the dated tasks of one configured
 * board in the Tuturuuu workspace, reduced to the Day plan fields. The caller must be signed in (401) with a confirmed @tuturuuu.com
 * account that is a member of the Tuturuuu workspace (403), so an offboarded
 * member loses access even while the address still exists. All of it is
 * decided before anything about the plan is read.
 * The roadmap Worker calls it per page view with the viewer's own session
 * cookies. It only reads.
 */
export async function GET(request: NextRequest) {
  await connection();
  const { user } = await resolveAuthenticatedSessionUser(request);
  if (!user?.id) return reply({ error: 'Unauthorized' }, 401);

  try {
    const sbAdmin = await createAdminClient({ noCookie: true });
    // The email comes from the current Auth record, never the session claims.
    if (!canReadDayPlan(await getVerifiedAuthUser(sbAdmin, user.id)))
      return reply({ error: 'Forbidden' }, 403);
    const membership = await verifyWorkspaceMembershipType({
      requiredType: 'MEMBER',
      supabase: sbAdmin,
      userId: user.id,
      wsId: ROOT_WORKSPACE_ID,
    });
    if (!membership.ok) {
      if (membership.error === 'membership_lookup_failed')
        throw new Error('Tuturuuu membership lookup failed');
      return reply({ error: 'Forbidden' }, 403);
    }
    const boardId = process.env.ROADMAP_DAY_PLAN_BOARD_ID ?? '';
    if (!UUID.test(boardId))
      return reply({ error: 'Day plan is not configured' }, 503);
    const { data: board, error: boardError } = await sbAdmin
      .from('workspace_boards')
      .select('id, ticket_prefix, archived_at, deleted_at')
      .eq('id', boardId)
      .eq('ws_id', ROOT_WORKSPACE_ID)
      .maybeSingle();
    if (boardError) throw boardError;
    if (!board || board.archived_at || board.deleted_at)
      return reply({ error: 'Day plan not found' }, 404);

    const { data, error } = await sbAdmin
      .from('tasks')
      .select(DAY_PLAN_TASK_SELECT)
      .eq('list.board_id', board.id)
      // Only the four stage lists, never a deleted or archived one; and no
      // deleted, cancelled or undated task. What never ships never takes a
      // place under the row limit.
      .in('list.status', [...DAY_PLAN_LIST_STATUSES])
      .not('list.deleted', 'is', true)
      .not('list.archived', 'is', true)
      .is('deleted_at', null)
      .is('closed_at', null)
      .not('start_date', 'is', null)
      // Tasks of one day share a start date; the id keeps the cut stable.
      .order('start_date', { ascending: false })
      .order('id', { ascending: false })
      .limit(DAY_PLAN_ROW_LIMIT);
    if (error) throw error;
    const tasks = (data ?? []) as unknown as DayPlanSourceTask[];
    return reply({ items: shapeDayPlanItems(board, tasks) });
  } catch (error) {
    console.error('Failed to read the roadmap day plan', error);
    return reply({ error: 'Failed to read the day plan' }, 500);
  }
}
