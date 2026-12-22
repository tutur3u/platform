import { getVerifiedAuthEmail } from '@tuturuuu/supabase/next/user';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether `userId` may read the tasks of workspace `wsId`.
 *
 * A personal workspace admits only its creator; a member row there is not
 * enough. Any other workspace admits a `workspace_members` row of any type,
 * guests included. A missing or malformed workspace id is denied.
 *
 * Routes that call the task read RPCs through a service-role client run this
 * before the RPC, because the RPC's own workspace check does not apply to the
 * service role. Pass a client that can read `workspaces` and
 * `workspace_members` regardless of the caller (the admin client), so the
 * answer does not depend on row-level security.
 *
 * A failed lookup throws, so the route answers 500 rather than guessing.
 */
export async function canReadWorkspaceTasks(
  client: TypedSupabaseClient,
  userId: string,
  wsId: string
): Promise<boolean> {
  if (!UUID_PATTERN.test(wsId)) return false;

  const { data: workspace, error: workspaceError } = await client
    .from('workspaces')
    .select('personal, creator_id')
    .eq('id', wsId)
    .maybeSingle();
  if (workspaceError) throw workspaceError;
  if (!workspace) return false;

  if (workspace.personal) return workspace.creator_id === userId;

  const { data: membership, error: membershipError } = await client
    .from('workspace_members')
    .select('user_id')
    .eq('ws_id', wsId)
    .eq('user_id', userId)
    .maybeSingle();
  if (membershipError) throw membershipError;
  return membership !== null;
}

/** The board a listed task is on. */
export interface TaskBoardReference {
  id: string;
  ws_id: string;
}

/**
 * How a user reads the tasks of a board: through its workspace, or through a
 * share on the board with the stronger permission they hold.
 */
export type TaskBoardReadAccess = 'workspace' | 'edit' | 'view';

/**
 * The strongest live share `userId` holds on each of `boardIds`. A share is
 * addressed to a user id or to an email; only the confirmed Auth email counts,
 * never a profile email. Shares on a deleted board don't count.
 */
async function loadBoardSharePermissions(
  client: TypedSupabaseClient,
  userId: string,
  boardIds: string[]
): Promise<Map<string, 'edit' | 'view'>> {
  const liveShares = () =>
    client
      .from('task_board_shares')
      .select('board_id, permission, workspace_boards!inner(deleted_at)')
      .in('board_id', boardIds)
      .is('workspace_boards.deleted_at', null);

  const email = await getVerifiedAuthEmail(client, userId);
  const results = await Promise.all([
    liveShares().eq('shared_with_user_id', userId),
    ...(email ? [liveShares().eq('shared_with_email', email)] : []),
  ]);

  const permissions = new Map<string, 'edit' | 'view'>();
  for (const { data, error } of results) {
    if (error) throw error;
    for (const share of data ?? []) {
      if (share.permission === 'edit') {
        permissions.set(share.board_id, 'edit');
      } else if (
        share.permission === 'view' &&
        !permissions.has(share.board_id)
      ) {
        permissions.set(share.board_id, 'view');
      }
    }
  }
  return permissions;
}

/**
 * How `userId` may read the tasks of each board, keyed by board id. A board
 * they may not read has no entry.
 *
 * The workspace rule is `canReadWorkspaceTasks`, checked once per distinct
 * workspace. A share is read only for the boards that rule leaves out, and it
 * also counts on a board in someone else's personal workspace. An assignment
 * on its own never counts. Pass the admin client; a failed lookup throws.
 */
export async function loadTaskBoardReadAccess(
  client: TypedSupabaseClient,
  userId: string,
  boards: ReadonlyArray<TaskBoardReference>
): Promise<Map<string, TaskBoardReadAccess>> {
  const wsIds = [...new Set(boards.map((board) => board.ws_id))];
  const allowed = await Promise.all(
    wsIds.map((wsId) => canReadWorkspaceTasks(client, userId, wsId))
  );
  const readable = new Set(wsIds.filter((_, index) => allowed[index]));

  const access = new Map<string, TaskBoardReadAccess>();
  const otherBoardIds = new Set<string>();
  for (const board of boards) {
    if (readable.has(board.ws_id)) access.set(board.id, 'workspace');
    else otherBoardIds.add(board.id);
  }
  if (otherBoardIds.size === 0) return access;

  const shares = await loadBoardSharePermissions(client, userId, [
    ...otherBoardIds,
  ]);
  for (const [boardId, permission] of shares) access.set(boardId, permission);
  return access;
}

/**
 * Keeps the rows whose task is on a board `userId` may read, in their original
 * order, each with the access it was kept for. A row without a board is
 * dropped.
 *
 * A task list for a personal workspace spans every workspace the user has
 * tasks in, so the rows are checked with `loadTaskBoardReadAccess`. Pass the
 * admin client, as above; a failed lookup throws.
 */
export async function filterReadableTasks<Row>(
  client: TypedSupabaseClient,
  userId: string,
  rows: readonly Row[],
  boardOf: (row: Row) => Partial<TaskBoardReference> | null | undefined
): Promise<Array<{ access: TaskBoardReadAccess; row: Row }>> {
  const placed = rows.flatMap((row) => {
    const { id, ws_id } = boardOf(row) ?? {};
    return id && ws_id ? [{ board: { id, ws_id }, row }] : [];
  });
  const accessByBoard = await loadTaskBoardReadAccess(
    client,
    userId,
    placed.map(({ board }) => board)
  );

  return placed.flatMap(({ board, row }) => {
    const access = accessByBoard.get(board.id);
    return access ? [{ access, row }] : [];
  });
}
