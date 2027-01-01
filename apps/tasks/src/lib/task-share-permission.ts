import {
  getVerifiedAuthEmail,
  type SupabaseUser,
} from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  loadTaskBoardGuestSharesForBoard,
  strongestTaskBoardGuestPermission,
} from '@tuturuuu/tasks-api/server/board-access';
import {
  getPermissions,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';

export type TaskSharePermission = 'view' | 'edit';

type TaskPermissionInput = {
  /** A client with server access; the caller's session is checked before. */
  adminClient: TypedSupabaseClient;
  boardId: string;
  taskId: string;
  user: SupabaseUser;
  wsId: string;
};

/** The strongest share of this task for the person's account or mailbox. */
async function loadOwnTaskShare({
  adminClient,
  taskId,
  user,
}: Pick<TaskPermissionInput, 'adminClient' | 'taskId' | 'user'>) {
  const email = await getVerifiedAuthEmail(adminClient, user.id);

  const direct = await adminClient
    .from('task_shares')
    .select('permission')
    .eq('task_id', taskId)
    .eq('shared_with_user_id', user.id)
    .maybeSingle();
  if (direct.error) throw direct.error;

  const byEmail = email
    ? await adminClient
        .from('task_shares')
        .select('permission')
        .eq('task_id', taskId)
        .ilike('shared_with_email', email.replace(/[\\%_]/g, '\\$&'))
        .maybeSingle()
    : { data: null, error: null };
  if (byEmail.error) throw byEmail.error;

  return strongestTaskBoardGuestPermission([
    direct.data?.permission,
    byEmail.data?.permission,
  ]);
}

/**
 * What a workspace member may do with one task: edit with `manage_projects`,
 * an `edit` share of the board or an `edit` share of the task, view otherwise.
 * These are the rules of the task page. Membership is checked by the caller.
 */
export async function resolveMemberTaskPermission(
  input: TaskPermissionInput
): Promise<TaskSharePermission> {
  const { adminClient, boardId, user, wsId } = input;
  const permissions = await getPermissions({ user, wsId });
  if (!permissions) throw new Error('TASK_PERMISSION_LOOKUP_FAILED');
  if (permissions.containsPermission('manage_projects')) return 'edit';

  if ((await loadOwnTaskShare(input)) === 'edit') return 'edit';

  const boardShares = await loadTaskBoardGuestSharesForBoard({
    boardId,
    sbAdmin: adminClient,
    user,
    workspaceId: wsId,
  });
  return boardShares.some((share) => share.permission === 'edit')
    ? 'edit'
    : 'view';
}

/**
 * What the signed-in person may do with a task they open through its link.
 * `permission` is null for someone who is neither a member nor a recipient.
 */
export async function resolveLinkedTaskPermission(
  input: TaskPermissionInput
): Promise<
  | { error: NextResponse }
  | { isWorkspaceMember: boolean; permission: TaskSharePermission | null }
> {
  const membership = await verifyWorkspaceMembershipType({
    wsId: input.wsId,
    userId: input.user.id,
    supabase: input.adminClient,
  });

  if (membership.error === 'membership_lookup_failed') {
    return {
      error: NextResponse.json(
        { error: 'Failed to verify workspace access' },
        { status: 500 }
      ),
    };
  }

  return {
    isWorkspaceMember: membership.ok,
    permission: membership.ok
      ? await resolveMemberTaskPermission(input)
      : await loadOwnTaskShare(input),
  };
}

/** A task in the trash, in a deleted list or on a deleted board. */
export function isDeletedTask(
  task:
    | {
        deleted_at: string | null;
        task_lists: {
          deleted: boolean | null;
          workspace_boards: { deleted_at: string | null };
        };
      }
    | null
    | undefined
) {
  return Boolean(
    task?.deleted_at ||
    task?.task_lists?.deleted ||
    task?.task_lists?.workspace_boards?.deleted_at
  );
}
