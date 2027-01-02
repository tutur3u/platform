import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';

type BoardActor = NonNullable<Parameters<typeof getPermissions>[0]['user']>;

export type BoardPermanentDeleteResult =
  | 'deleted'
  | 'forbidden'
  | 'not_found'
  | 'not_in_trash';

/**
 * Archiving, trashing, restoring and deleting a board take its creator, or
 * anyone with `manage_projects`. The caller has verified full membership.
 */
export async function canManageBoardLifecycle({
  creatorId,
  user,
  wsId,
}: {
  creatorId: string | null;
  user: BoardActor;
  wsId: string;
}) {
  if (creatorId && creatorId === user.id) return true;
  const permissions = await getPermissions({ user, wsId });
  return permissions?.containsPermission('manage_projects') ?? false;
}

/**
 * Deletes a board that is already in the trash. The caller has verified that
 * the user is a full member of the workspace.
 */
export async function permanentlyDeleteBoard({
  boardId,
  sbAdmin,
  user,
  wsId,
}: {
  boardId: string;
  sbAdmin: TypedSupabaseClient;
  user: BoardActor;
  wsId: string;
}): Promise<BoardPermanentDeleteResult> {
  const { data: board, error } = await sbAdmin
    .from('workspace_boards')
    .select('creator_id, deleted_at')
    .eq('id', boardId)
    .eq('ws_id', wsId)
    .maybeSingle();

  if (error) throw error;
  if (!board) return 'not_found';
  if (
    !(await canManageBoardLifecycle({
      creatorId: board.creator_id,
      user,
      wsId,
    }))
  ) {
    return 'forbidden';
  }
  if (!board.deleted_at) return 'not_in_trash';

  // The board can be restored in between, so the trash state is part of the
  // delete itself.
  const { data: deleted, error: deleteError } = await sbAdmin
    .from('workspace_boards')
    .delete()
    .eq('id', boardId)
    .eq('ws_id', wsId)
    .not('deleted_at', 'is', null)
    .select('id');

  if (deleteError) throw deleteError;
  return deleted?.length ? 'deleted' : 'not_in_trash';
}
