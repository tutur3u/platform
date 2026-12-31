import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { countCurrentCycleTasks } from '@tuturuuu/tasks-ui/tu-do/cycles/task-cycles-page-model';
import {
  MAX_MEDIUM_TEXT_LENGTH,
  MAX_NAME_LENGTH,
} from '@tuturuuu/utils/constants';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';
import {
  resolveCoMemberDisplayNames,
  withCoMemberDisplayName,
} from '@/lib/co-member-display-names';
import { requireCycleManager } from './_access';

const cycleStatusSchema = z.enum([
  'planned',
  'active',
  'completed',
  'cancelled',
]);

const createCycleSchema = z.object({
  name: z.string().min(1, 'Cycle name is required').max(MAX_NAME_LENGTH),
  description: z.string().max(MAX_MEDIUM_TEXT_LENGTH).optional(),
  status: cycleStatusSchema.optional(),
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

type CycleRow = {
  id: string;
  name: string;
  description: string | null;
  status: string | null;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  board_id?: string | null;
  deleted?: boolean | null;
  creator: {
    id: string;
    display_name: string | null;
    handle?: string | null;
    avatar_url: string | null;
  } | null;
  task_cycle_tasks: { task_id: string; created_at: string | null }[] | null;
};

// A task linked to several workspace cycles counts only in its newest one.
const serializeCycles = (
  rows: CycleRow[],
  names: ReadonlyMap<string, string> = new Map()
) => {
  const counts = countCurrentCycleTasks(rows);
  return rows.map((cycle) => ({
    id: cycle.id,
    name: cycle.name,
    description: cycle.description,
    status: cycle.status,
    start_date: cycle.start_date,
    end_date: cycle.end_date,
    created_at: cycle.created_at,
    creator: cycle.creator
      ? withCoMemberDisplayName(
          {
            id: cycle.creator.id,
            display_name: cycle.creator.display_name,
            avatar_url: cycle.creator.avatar_url,
          },
          names
        )
      : null,
    tasksCount: counts.get(cycle.id) ?? 0,
  }));
};

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ wsId: string }> }
) {
  try {
    const { wsId } = await params;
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

    // Membership is settled above; rows are read with server access.
    const sbAdmin = await createAdminClient();
    const { data: cycles, error } = await sbAdmin
      .from('task_cycles')
      .select(
        `
          *,
          creator:users!task_cycles_creator_id_fkey(
            id,
            display_name,
            handle,
            avatar_url
          ),
          task_cycle_tasks(
            task_id,
            created_at
          )
        `
      )
      .eq('ws_id', wsId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching task cycles:', error);
      return NextResponse.json(
        { error: 'Failed to fetch cycles' },
        { status: 500 }
      );
    }

    const rows = (cycles ?? []) as CycleRow[];
    const creators = rows.flatMap((cycle) =>
      cycle.creator ? [cycle.creator] : []
    );
    const names =
      creators.length > 0
        ? await resolveCoMemberDisplayNames({
            admin: sbAdmin,
            wsId,
            viewerUserId: user.id,
            users: creators,
          })
        : new Map<string, string>();

    return NextResponse.json(serializeCycles(rows, names));
  } catch (error) {
    console.error('Error in GET /api/v1/workspaces/[wsId]/task-cycles:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ wsId: string }> }
) {
  try {
    const { wsId } = await params;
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

    const raw = await request.json();
    const parsed = createCycleSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.message || 'Invalid input' },
        { status: 400 }
      );
    }
    const { name, description, status, start_date, end_date } = parsed.data;

    const sbAdmin = await createAdminClient();
    const { data: cycle, error } = await sbAdmin
      .from('task_cycles')
      .insert({
        name,
        description: description || null,
        status: status ?? 'planned',
        start_date: start_date ? start_date : null,
        end_date: end_date ? end_date : null,
        ws_id: wsId,
        creator_id: user.id,
      })
      .select('*')
      .single();

    if (error || !cycle) {
      console.error('Error creating task cycle:', error);
      return NextResponse.json(
        { error: 'Failed to create cycle' },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        id: cycle.id,
        name: cycle.name,
        description: cycle.description,
        status: cycle.status,
        start_date: cycle.start_date,
        end_date: cycle.end_date,
        created_at: cycle.created_at,
        creator: null,
        tasksCount: 0,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error(
      'Error in POST /api/v1/workspaces/[wsId]/task-cycles:',
      error
    );
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
