import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  getMindBoardGraphSnapshot,
  listMindBoards,
} from '@tuturuuu/internal-api/mind';
import { resolveWorkspaceId } from '@tuturuuu/utils/constants';
import { z } from 'zod';

export type MindRoute = { wsId: string; boardId?: string };

export async function readMind(
  { wsId, boardId }: MindRoute,
  signal: AbortSignal
) {
  const workspaceId = resolveWorkspaceId(wsId);
  const options = { signal, maxRetries: 0 };
  // The API resolves personal and workspace handles after authentication.
  const expected = z.guid().safeParse(workspaceId.toLowerCase());
  if (boardId === undefined) {
    const { boards } = await listMindBoards({ ...options, workspaceId });
    const scope = expected.success ? expected.data : boards[0]?.wsId;
    if (
      boards.some(
        (board) => board.wsId !== scope || !z.guid().safeParse(board.id).success
      )
    ) {
      throw new InternalApiError('Invalid board list', 404);
    }
    return { kind: 'list', boards } as const;
  }
  if (!z.guid().safeParse(boardId).success) {
    throw new InternalApiError('Invalid board', 404);
  }
  const { board, edges, groups, links, nodes, tags } =
    await getMindBoardGraphSnapshot(workspaceId, boardId, options);
  if (
    board.id !== boardId.toLowerCase() ||
    (expected.success && board.wsId !== expected.data)
  ) {
    throw new InternalApiError('Invalid board scope', 404);
  }
  return {
    kind: 'graph',
    graph: { board, edges, groups, links, nodes, tags },
  } as const;
}
