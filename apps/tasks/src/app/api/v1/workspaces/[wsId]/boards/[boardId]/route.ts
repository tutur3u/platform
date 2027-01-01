import { CLI_APP_TARGET_APP } from '@tuturuuu/auth/cli-session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  canManageBoardLifecycle,
  permanentlyDeleteBoard,
} from '@tuturuuu/tasks-api/server/board/permanent-delete';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';

const paramsSchema = z.object({
  wsId: z.string().min(1),
  boardId: z.guid(),
});

const TASK_BOARD_NAME_EXISTS_CODE = 'TASK_BOARD_NAME_EXISTS';
const TASK_BOARD_NAME_EXISTS_ERROR =
  'A task board with this name already exists';

function isUniqueViolation(error: unknown) {
  return error instanceof Object && 'code' in error && error.code === '23505';
}

function taskBoardNameExistsResponse() {
  return NextResponse.json(
    {
      code: TASK_BOARD_NAME_EXISTS_CODE,
      error: TASK_BOARD_NAME_EXISTS_ERROR,
    },
    { status: 409 }
  );
}

interface BoardParams {
  wsId: string;
  boardId: string;
}

type SessionAuthContext = Parameters<Parameters<typeof withSessionAuth>[0]>[1];

const BOARD_LIFECYCLE_APP_SESSION_AUTH = {
  targetApp: [CLI_APP_TARGET_APP, 'calendar', 'tasks'],
} as const;

async function requireWorkspaceMembership(
  supabase: SessionAuthContext['supabase'],
  wsId: string,
  user: SessionAuthContext['user']
) {
  const memberCheck = await verifyWorkspaceMembershipType({
    wsId,
    userId: user.id,
    supabase,
  });

  if (memberCheck.error === 'membership_lookup_failed') {
    return NextResponse.json(
      { error: 'Failed to verify workspace access' },
      { status: 500 }
    );
  }

  if (!memberCheck.ok) {
    return NextResponse.json(
      { error: "You don't have access to this workspace" },
      { status: 403 }
    );
  }

  return null;
}

// DELETE handler for permanent deletion
export const DELETE = withSessionAuth<BoardParams>(
  async (_req, { user, supabase }, rawParams) => {
    try {
      const rawWsId = paramsSchema.parse(rawParams).wsId;
      const { boardId } = paramsSchema.parse(rawParams);
      const wsId = await normalizeWorkspaceId(rawWsId, supabase);

      const accessError = await requireWorkspaceMembership(
        supabase,
        wsId,
        user
      );
      if (accessError) return accessError;

      const result = await permanentlyDeleteBoard({
        boardId,
        sbAdmin: (await createAdminClient()) as TypedSupabaseClient,
        user,
        wsId,
      });

      if (result === 'not_found') {
        return NextResponse.json({ error: 'Board not found' }, { status: 404 });
      }

      if (result === 'forbidden') {
        return NextResponse.json(
          { error: "You don't have permission to perform this operation" },
          { status: 403 }
        );
      }

      if (result === 'not_in_trash') {
        return NextResponse.json(
          { error: 'Board must be moved to trash first' },
          { status: 400 }
        );
      }

      return NextResponse.json({ success: true });
    } catch (error) {
      console.error('Error in DELETE board handler:', error);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }
  },
  { allowAppSessionAuth: BOARD_LIFECYCLE_APP_SESSION_AUTH }
);

// PATCH handler for restoration
const restoreBodySchema = z.object({
  restore: z.boolean(),
});

export const PATCH = withSessionAuth<BoardParams>(
  async (req, { user, supabase }, rawParams) => {
    try {
      const rawWsId = paramsSchema.parse(rawParams).wsId;
      const { boardId } = paramsSchema.parse(rawParams);
      const wsId = await normalizeWorkspaceId(rawWsId, supabase);

      const accessError = await requireWorkspaceMembership(
        supabase,
        wsId,
        user
      );
      if (accessError) return accessError;

      const body = await req.json();
      const { restore } = restoreBodySchema.parse(body);

      if (!restore) {
        return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
      }

      const sbAdmin = await createAdminClient();

      const { data: board, error: boardCheckError } = await sbAdmin
        .from('workspace_boards')
        .select('id, creator_id, deleted_at')
        .eq('id', boardId)
        .eq('ws_id', wsId)
        .single();

      if (boardCheckError || !board) {
        return NextResponse.json({ error: 'Board not found' }, { status: 404 });
      }

      if (
        !(await canManageBoardLifecycle({
          creatorId: board.creator_id,
          user,
          wsId,
        }))
      ) {
        return NextResponse.json(
          { error: "You don't have permission to perform this operation" },
          { status: 403 }
        );
      }

      if (!board.deleted_at) {
        return NextResponse.json(
          { error: 'Board is not in trash' },
          { status: 400 }
        );
      }

      const { error: restoreError } = await sbAdmin
        .from('workspace_boards')
        .update({ deleted_at: null })
        .eq('id', boardId)
        .eq('ws_id', wsId);

      if (restoreError) {
        if (isUniqueViolation(restoreError)) {
          return taskBoardNameExistsResponse();
        }

        console.error('Error restoring board:', restoreError);
        return NextResponse.json(
          { error: 'Failed to restore board' },
          { status: 500 }
        );
      }

      return NextResponse.json({ success: true });
    } catch (error) {
      console.error('Error in PATCH board handler:', error);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }
  },
  { allowAppSessionAuth: BOARD_LIFECYCLE_APP_SESSION_AUTH }
);

// PUT handler for soft deletion (moving to trash)
export const PUT = withSessionAuth<BoardParams>(
  async (_req, { user, supabase }, rawParams) => {
    try {
      const rawWsId = paramsSchema.parse(rawParams).wsId;
      const { boardId } = paramsSchema.parse(rawParams);
      const wsId = await normalizeWorkspaceId(rawWsId, supabase);

      const accessError = await requireWorkspaceMembership(
        supabase,
        wsId,
        user
      );
      if (accessError) return accessError;

      const sbAdmin = await createAdminClient();

      const { data: board, error: boardCheckError } = await sbAdmin
        .from('workspace_boards')
        .select('id, creator_id, deleted_at')
        .eq('id', boardId)
        .eq('ws_id', wsId)
        .single();

      if (boardCheckError || !board) {
        return NextResponse.json({ error: 'Board not found' }, { status: 404 });
      }

      if (
        !(await canManageBoardLifecycle({
          creatorId: board.creator_id,
          user,
          wsId,
        }))
      ) {
        return NextResponse.json(
          { error: "You don't have permission to perform this operation" },
          { status: 403 }
        );
      }

      if (board.deleted_at) {
        return NextResponse.json(
          { error: 'Board is already in trash' },
          { status: 400 }
        );
      }

      const { error: softDeleteError } = await sbAdmin
        .from('workspace_boards')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', boardId)
        .eq('ws_id', wsId);

      if (softDeleteError) {
        console.error('Error moving board to trash:', softDeleteError);
        return NextResponse.json(
          { error: 'Failed to move board to trash' },
          { status: 500 }
        );
      }

      return NextResponse.json({ success: true });
    } catch (error) {
      console.error('Error in PUT board handler:', error);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }
  },
  { allowAppSessionAuth: BOARD_LIFECYCLE_APP_SESSION_AUTH }
);
