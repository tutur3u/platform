import { CLI_APP_TARGET_APP } from '@tuturuuu/auth/cli-session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import {
  resolveCoMemberDisplayNames,
  withCoMemberDisplayName,
} from '@/lib/co-member-display-names';
import { requireInitiativeManager } from './_access';

const initiativeStatusSchema = z.enum([
  'active',
  'completed',
  'on_hold',
  'cancelled',
]);

const createInitiativeSchema = z.object({
  name: z
    .string()
    .min(1, 'Initiative name is required')
    .max(255, 'Initiative name too long'),
  description: z.string().max(1000, 'Description too long').optional(),
  status: initiativeStatusSchema.optional(),
});

const TASK_INITIATIVES_APP_SESSION_AUTH = {
  targetApp: [CLI_APP_TARGET_APP, 'tasks'],
} as const;

type InitiativeRow = {
  id: string;
  name: string;
  description: string | null;
  status: string | null;
  created_at: string;
  creator: {
    id: string;
    display_name: string | null;
    handle?: string | null;
    avatar_url: string | null;
  } | null;
  task_project_initiatives:
    | {
        project_id: string;
        project: {
          id: string;
          name: string;
          status: string | null;
        } | null;
      }[]
    | null;
};

const serializeInitiatives = (
  rows: InitiativeRow[],
  names: ReadonlyMap<string, string> = new Map()
) =>
  rows.map((initiative) => ({
    id: initiative.id,
    name: initiative.name,
    description: initiative.description,
    status: initiative.status,
    created_at: initiative.created_at,
    creator: initiative.creator
      ? withCoMemberDisplayName(initiative.creator, names)
      : null,
    projectsCount: initiative.task_project_initiatives?.length ?? 0,
    linkedProjects:
      initiative.task_project_initiatives?.flatMap((link) =>
        link.project ? [link.project] : []
      ) ?? [],
  }));

export const GET = withSessionAuth<{ wsId: string }>(
  async (_request, { supabase, user }, { wsId: rawWsId }) => {
    try {
      const wsId = await normalizeWorkspaceId(rawWsId, supabase);
      const sbAdmin = await createAdminClient();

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

      const { data: initiatives, error } = await sbAdmin
        .from('task_initiatives')
        .select(
          `
          *,
          creator:users!task_initiatives_creator_id_fkey(
            id,
            display_name,
            handle,
            avatar_url
          ),
          task_project_initiatives(
            project_id,
            project:task_projects(
              id,
              name,
              status
            )
          )
        `
        )
        .eq('ws_id', wsId)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Error fetching task initiatives:', error);
        return NextResponse.json(
          { error: 'Failed to fetch initiatives' },
          { status: 500 }
        );
      }

      const rows = (initiatives ?? []) as InitiativeRow[];
      const names = await resolveCoMemberDisplayNames({
        admin: sbAdmin,
        wsId,
        viewerUserId: user.id,
        users: rows.flatMap((initiative) =>
          initiative.creator ? [initiative.creator] : []
        ),
      });

      return NextResponse.json(serializeInitiatives(rows, names));
    } catch (error) {
      console.error(
        'Error in GET /api/v1/workspaces/[wsId]/task-initiatives:',
        error
      );
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }
  },
  { allowAppSessionAuth: TASK_INITIATIVES_APP_SESSION_AUTH }
);

export const POST = withSessionAuth<{ wsId: string }>(
  async (request: NextRequest, { supabase, user }, { wsId: rawWsId }) => {
    try {
      const wsId = await normalizeWorkspaceId(rawWsId, supabase);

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

      const denied = await requireInitiativeManager(wsId, user);
      if (denied) return denied;

      const sbAdmin = await createAdminClient();

      const body = await request.json();
      const { name, description, status } = createInitiativeSchema.parse(body);

      const { data: initiative, error } = await sbAdmin
        .from('task_initiatives')
        .insert({
          name,
          description: description || null,
          status: status ?? 'active',
          ws_id: wsId,
          creator_id: user.id,
        })
        .select('*')
        .single();

      if (error || !initiative) {
        console.error('Error creating task initiative:', error);
        return NextResponse.json(
          { error: 'Failed to create initiative' },
          { status: 500 }
        );
      }

      return NextResponse.json(
        {
          id: initiative.id,
          name: initiative.name,
          description: initiative.description,
          status: initiative.status,
          created_at: initiative.created_at,
          creator: null,
          projectsCount: 0,
          linkedProjects: [],
        },
        { status: 201 }
      );
    } catch (error) {
      if (error instanceof z.ZodError) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      console.error(
        'Error in POST /api/v1/workspaces/[wsId]/task-initiatives:',
        error
      );
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }
  },
  { allowAppSessionAuth: TASK_INITIATIVES_APP_SESSION_AUTH }
);
