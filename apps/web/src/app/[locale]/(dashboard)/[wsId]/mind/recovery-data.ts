import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  getMindBoardGraphSnapshot,
  listMindBoards,
} from '@tuturuuu/internal-api/mind';
import { resolveWorkspaceId } from '@tuturuuu/utils/constants';
import { z } from 'zod';

export type MindRoute = { wsId: string; boardId?: string };

const recoveryScope = z.object({
  recoveryScope: z.object({ actorId: z.string(), workspaceId: z.guid() }),
});

function verifiedWorkspace(
  response: unknown,
  actorId: string,
  workspaceId: string
) {
  const result = recoveryScope.safeParse(response);
  const expected = z.guid().safeParse(workspaceId.toLowerCase());
  if (
    !result.success ||
    result.data.recoveryScope.actorId !== actorId ||
    (expected.success &&
      result.data.recoveryScope.workspaceId !== expected.data)
  ) {
    throw new InternalApiError('Invalid recovery scope', 403);
  }
  return result.data.recoveryScope.workspaceId;
}

export async function readMind(
  { wsId, boardId }: MindRoute,
  actorId: string,
  signal: AbortSignal
) {
  const workspaceId = resolveWorkspaceId(wsId);
  const options = {
    signal,
    maxRetries: 0,
    defaultHeaders: { 'X-Mind-Recovery-Actor': actorId },
  };
  if (boardId === undefined) {
    const response = await listMindBoards({ ...options, workspaceId });
    const scope = verifiedWorkspace(response, actorId, workspaceId);
    const { boards } = response;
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
  const response = await getMindBoardGraphSnapshot(
    workspaceId,
    boardId,
    options
  );
  const scope = verifiedWorkspace(response, actorId, workspaceId);
  const { board, edges, groups, links, nodes, tags } = response;
  if (board.id !== boardId.toLowerCase() || board.wsId !== scope) {
    throw new InternalApiError('Invalid board scope', 404);
  }
  return {
    kind: 'graph',
    graph: { board, edges, groups, links, nodes, tags },
  } as const;
}
