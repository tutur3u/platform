import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';

const requestSchema = z
  .object({
    boardId: z.guid().optional(),
    projectIds: z
      .array(z.guid())
      .max(1000)
      .default([])
      .transform((projectIds) => [...new Set(projectIds)]),
  })
  .strict()
  .refine((value) => !!value.boardId || value.projectIds.length > 0, {
    message: 'boardId or projectIds is required',
  });

export async function POST(request: Request) {
  try {
    let supabase = await createClient(request);
    const sbAdmin = await createAdminClient();

    const {
      user,
      authError,
      supabase: sessionSupabase,
    } = await resolveAuthenticatedSessionUser(request);
    if (sessionSupabase) supabase = sessionSupabase;

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let jsonBody: unknown;
    try {
      jsonBody = await request.json();
    } catch (error) {
      console.error('Malformed JSON in resolve-workspace request:', error);
      return NextResponse.json(
        { error: 'Malformed JSON body' },
        { status: 400 }
      );
    }

    const body = requestSchema.safeParse(jsonBody);
    if (!body.success) {
      return NextResponse.json(
        { error: body.error.issues[0]?.message ?? 'Invalid request body' },
        { status: 400 }
      );
    }

    const hasWorkspaceAccess = async (workspaceId: string) => {
      const membership = await verifyWorkspaceMembershipType({
        wsId: workspaceId,
        userId: user.id,
        supabase: supabase,
      });

      if (membership.error === 'membership_lookup_failed') {
        console.error(
          'Failed to verify workspace membership:',
          membership.error
        );
        throw new Error('WORKSPACE_MEMBERSHIP_LOOKUP_FAILED');
      }

      return membership.ok;
    };

    const candidateWorkspaceIds = new Set<string>();

    if (body.data.boardId) {
      const { data: board, error: boardError } = await sbAdmin
        .from('workspace_boards')
        .select('ws_id')
        .eq('id', body.data.boardId)
        .maybeSingle();

      if (boardError) {
        console.error('Failed to resolve workspace from board:', boardError);
        return NextResponse.json(
          { error: 'Failed to resolve workspace' },
          { status: 500 }
        );
      }

      // A board of a workspace the person isn't in counts as not found.
      if (board?.ws_id && (await hasWorkspaceAccess(board.ws_id))) {
        candidateWorkspaceIds.add(board.ws_id);
      }
    }

    if (body.data.projectIds.length > 0) {
      const projectIds = body.data.projectIds;
      const batchSize = 1000;

      for (let i = 0; i < projectIds.length; i += batchSize) {
        const batchIds = projectIds.slice(i, i + batchSize);
        // Server access reads every workspace, so the query itself keeps to
        // workspaces the person is a member of: other IDs count as not found.
        const { data: projects, error: projectError } = await sbAdmin
          .from('task_projects')
          .select(
            'ws_id, workspaces!inner(workspace_members!inner(user_id, type))'
          )
          .in('id', batchIds)
          .eq('workspaces.workspace_members.user_id', user.id)
          .eq('workspaces.workspace_members.type', 'MEMBER');

        if (projectError) {
          console.error(
            'Failed to resolve workspace from projects:',
            projectError
          );
          return NextResponse.json(
            { error: 'Failed to resolve workspace' },
            { status: 500 }
          );
        }

        if (!projects || projects.length === 0) {
          continue;
        }

        for (const project of projects) {
          if (project.ws_id) {
            candidateWorkspaceIds.add(project.ws_id);
          }
        }
      }
    }

    if (candidateWorkspaceIds.size === 0) {
      return NextResponse.json(
        { error: 'Workspace not found' },
        { status: 404 }
      );
    }

    if (candidateWorkspaceIds.size > 1) {
      return NextResponse.json(
        { error: 'Conflicting workspaces for supplied IDs' },
        { status: 409 }
      );
    }

    const [workspaceId] = Array.from(candidateWorkspaceIds);

    try {
      const hasAccess = await hasWorkspaceAccess(workspaceId!);
      if (!hasAccess) {
        return NextResponse.json(
          { error: 'Workspace not found' },
          { status: 404 }
        );
      }
    } catch (error) {
      console.error('Error during workspace membership verification:', error);
      return NextResponse.json(
        { error: 'Failed to verify workspace membership' },
        { status: 500 }
      );
    }

    return NextResponse.json({ workspaceId });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === 'WORKSPACE_MEMBERSHIP_LOOKUP_FAILED'
    ) {
      return NextResponse.json(
        { error: 'Failed to verify workspace membership' },
        { status: 500 }
      );
    }
    console.error('Error resolving task project workspace:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
