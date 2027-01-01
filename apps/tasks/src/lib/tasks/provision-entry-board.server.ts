import { InternalApiError } from '@tuturuuu/internal-api';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { Database } from '@tuturuuu/types';
import {
  getPermissions,
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';
import { provisionEntryTaskBoard } from './entry-task-board';

type HeadersLike = Pick<Headers, 'get'>;

const TASK_BOARD_NAME_EXISTS_CODE = 'TASK_BOARD_NAME_EXISTS';
const TASK_BOARD_NAME_EXISTS_ERROR =
  'A task board with this name already exists';

function isUniqueViolation(error: unknown) {
  return error instanceof Object && 'code' in error && error.code === '23505';
}

async function readWorkspaceCaller(
  workspaceId: string,
  requestHeaders: HeadersLike
) {
  const { authError, supabase, user } = await resolveAuthenticatedSessionUser({
    headers: requestHeaders,
  });

  if (authError || !user || !supabase) {
    throw new InternalApiError('Unauthorized', 401);
  }

  const wsId = await normalizeWorkspaceId(workspaceId, supabase);
  const permissions = await getPermissions({ wsId, user });
  return {
    mayManageBoards:
      permissions?.containsPermission('manage_projects') === true,
    permissionsRead: permissions !== null,
    supabase,
    user,
    wsId,
  };
}

async function requireWorkspaceMember({
  supabase,
  user,
  wsId,
}: Pick<
  Awaited<ReturnType<typeof readWorkspaceCaller>>,
  'supabase' | 'user' | 'wsId'
>) {
  const memberCheck = await verifyWorkspaceMembershipType({
    wsId,
    userId: user.id,
    supabase,
  });

  if (memberCheck.error === 'membership_lookup_failed') {
    throw new InternalApiError('Failed to verify workspace access', 500);
  }

  if (!memberCheck.ok) {
    throw new InternalApiError('Workspace access denied', 403);
  }
}

async function createBoardAdminClient() {
  return (await createAdminClient({ noCookie: true })) as TypedSupabaseClient;
}

async function authorizeWorkspaceBoardMutation(
  workspaceId: string,
  requestHeaders: HeadersLike
) {
  const caller = await readWorkspaceCaller(workspaceId, requestHeaders);
  if (!caller.mayManageBoards) {
    throw new InternalApiError(
      "You don't have permission to perform this operation",
      403
    );
  }
  await requireWorkspaceMember(caller);

  return {
    sbAdmin: await createBoardAdminClient(),
    user: caller.user,
    wsId: caller.wsId,
  };
}

/**
 * Where a member without `manage_projects` starts: their preferred board when
 * it is active, else the workspace's first active one, else no board. Every
 * member may view these boards by their address. Answers null, and reads no
 * board, for somebody who may manage boards or whose permissions are unknown.
 */
export async function findViewerEntryBoard(
  workspaceId: string,
  preferredBoardId: string | null,
  requestHeaders: HeadersLike
): Promise<{ boardId: string | null } | null> {
  const caller = await readWorkspaceCaller(workspaceId, requestHeaders);
  if (caller.mayManageBoards || !caller.permissionsRead) return null;
  await requireWorkspaceMember(caller);

  const sbAdmin = await createBoardAdminClient();
  const { data: boards, error } = await sbAdmin
    .from('workspace_boards')
    .select('id')
    .eq('ws_id', caller.wsId)
    .is('archived_at', null)
    .is('deleted_at', null)
    .order('name', { ascending: true })
    .order('created_at', { ascending: false });
  if (error) {
    throw new InternalApiError('Failed to load workspace boards', 500);
  }

  const board =
    boards.find(({ id }) => id === preferredBoardId) ?? boards[0] ?? null;
  return { boardId: board?.id ?? null };
}

/**
 * Provisions a workspace's automatic entry task board directly on the server
 * using the caller's own session, workspace membership, and `manage_projects`
 * permission checks without routing through browser-facing HTTP admission.
 */
export async function provisionAuthorizedEntryBoard(
  workspaceId: string,
  name: string,
  requestHeaders: HeadersLike
): Promise<{
  board: { id: string; name: string | null };
  created: boolean;
  wsId: string;
}> {
  const { sbAdmin, user, wsId } = await authorizeWorkspaceBoardMutation(
    workspaceId,
    requestHeaders
  );

  const insertPayload: Database['public']['Tables']['workspace_boards']['Insert'] =
    {
      ws_id: wsId,
      name: name.trim() || 'Untitled Board',
      icon: null,
      creator_id: user.id,
    };

  try {
    const entry = await provisionEntryTaskBoard(sbAdmin, {
      ...insertPayload,
      ws_id: wsId,
    });
    if (entry) {
      return {
        board: { id: entry.board.id, name: entry.board.name },
        created: entry.created,
        wsId,
      };
    }
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new InternalApiError(
        TASK_BOARD_NAME_EXISTS_ERROR,
        409,
        TASK_BOARD_NAME_EXISTS_CODE
      );
    }
    throw new InternalApiError('Failed to create workspace board', 500);
  }

  const { data, error } = await sbAdmin
    .from('workspace_boards')
    .insert(insertPayload)
    .select('*')
    .single();

  if (error) {
    if (isUniqueViolation(error)) {
      throw new InternalApiError(
        TASK_BOARD_NAME_EXISTS_ERROR,
        409,
        TASK_BOARD_NAME_EXISTS_CODE
      );
    }
    throw new InternalApiError('Failed to create workspace board', 500);
  }

  return {
    board: { id: data.id, name: data.name },
    created: true,
    wsId,
  };
}

/**
 * Localizes default task list names on a newly provisioned entry board under
 * the caller's own verified workspace session and permissions.
 */
export async function renameAuthorizedBoardDefaultLists(
  workspaceId: string,
  boardId: string,
  listNamesByDefault: Record<string, string>,
  requestHeaders: HeadersLike
): Promise<void> {
  const { sbAdmin, wsId } = await authorizeWorkspaceBoardMutation(
    workspaceId,
    requestHeaders
  );

  const { data: board } = await sbAdmin
    .from('workspace_boards')
    .select('id')
    .eq('id', boardId)
    .eq('ws_id', wsId)
    .maybeSingle();

  if (!board) return;

  const { data: lists, error } = await sbAdmin
    .from('task_lists')
    .select('id, name')
    .eq('board_id', boardId)
    .eq('deleted', false);

  if (error || !lists?.length) return;

  await Promise.all(
    lists
      .filter(
        (list) =>
          typeof list.name === 'string' &&
          Object.hasOwn(listNamesByDefault, list.name) &&
          Boolean(listNamesByDefault[list.name])
      )
      .map((list) =>
        sbAdmin
          .from('task_lists')
          .update({ name: listNamesByDefault[list.name!]! })
          .eq('id', list.id)
          .eq('board_id', boardId)
      )
  );
}
