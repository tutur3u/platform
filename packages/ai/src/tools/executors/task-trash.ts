import type { MiraToolContext } from '../mira-tool-types';
import { getWorkspaceContextWorkspaceId } from '../workspace-context';
import { getTaskListBoardId } from './scope-helpers';

export async function executeDeleteBoard(
  args: Record<string, unknown>,
  ctx: MiraToolContext
) {
  const boardId = args.boardId as string;

  const { error, count } = await ctx.supabase
    .from('workspace_boards')
    .update({ deleted_at: new Date().toISOString() }, { count: 'exact' })
    .is('deleted_at', null)
    .eq('id', boardId)
    .eq('ws_id', getWorkspaceContextWorkspaceId(ctx));

  if (error) return { error: error.message };
  if (count !== 1) return { error: 'Board not found or already in trash' };
  return { success: true, message: `Board ${boardId} moved to trash` };
}

export async function executeDeleteTaskList(
  args: Record<string, unknown>,
  ctx: MiraToolContext
) {
  const listId = args.listId as string;

  let boardId: string | null;
  try {
    boardId = await getTaskListBoardId(ctx, listId);
    if (!boardId) {
      return { error: 'List not found in current workspace' };
    }
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : 'List lookup failed',
    };
  }

  const { error, count } = await ctx.supabase
    .from('task_lists')
    .update({ deleted: true }, { count: 'exact' })
    .eq('board_id', boardId)
    .eq('id', listId);

  if (error) return { error: error.message };
  if (count !== 1) return { error: 'List not found' };
  return { success: true, message: `List ${listId} moved to trash` };
}
