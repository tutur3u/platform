import {
  applyMindAiPatch,
  createMindBoard,
  getMindBoardGraphSnapshot,
  listMindAiPatches,
  listMindBoards,
} from '@tuturuuu/internal-api/mind';
import type { MindPatchProposal } from '../components/mind/MindPatchCard.tsx';
import type { MindBoardSummary } from '../components/mind/surface-copy.ts';
import type { WorldsDataSource } from './worlds-data.ts';
import { WorldsDataUnavailableError } from './worlds-data-errors.ts';

type PlatformBoard = Awaited<
  ReturnType<typeof listMindBoards>
>['boards'][number];
type PlatformPatch = Awaited<
  ReturnType<typeof listMindAiPatches>
>['patches'][number];

const patchState = {
  draft: 'pending',
  applied: 'applied',
  rejected: 'discarded',
} as const satisfies Record<
  PlatformPatch['status'],
  MindPatchProposal['state']
>;

export function toMindBoardSummary(board: PlatformBoard): MindBoardSummary {
  return {
    id: board.id,
    title: board.title,
    description: board.description,
    updatedAt: board.updatedAt,
    nodeCount: board.nodeCount,
    edgeCount: board.edgeCount,
  };
}

export function toMindPatchProposal(patch: PlatformPatch): MindPatchProposal {
  const operations = patch.patch?.operations ?? [];
  const count = (prefix: 'create_' | 'delete_') =>
    operations.filter((operation) => operation.kind.startsWith(prefix)).length;
  return {
    id: patch.id,
    summary: patch.summary || patch.patch?.summary || '',
    additions: count('create_'),
    removals: count('delete_'),
    state: patchState[patch.status] ?? 'failed',
  };
}

const notConnected = () => Promise.reject(new WorldsDataUnavailableError());

/**
 * Mind reads and writes through `@tuturuuu/internal-api/mind`. The Web API
 * exposes no proposal or discard endpoint for AI patches, so those actions
 * reject as not connected.
 */
export const mindWorldsData = {
  async listMindBoards(wsId) {
    const { boards } = await listMindBoards({ workspaceId: wsId });
    return boards.map(toMindBoardSummary);
  },
  async createMindBoard(wsId, input) {
    await createMindBoard(
      {
        title: input.title.trim(),
        description: input.description.trim() || null,
      },
      { workspaceId: wsId }
    );
  },
  async getMindBoard(wsId, boardId) {
    const [snapshot, { patches }] = await Promise.all([
      getMindBoardGraphSnapshot(wsId, boardId),
      listMindAiPatches(wsId, boardId),
    ]);
    return {
      board: { id: snapshot.board.id, title: snapshot.board.title },
      patches: patches.map(toMindPatchProposal),
    };
  },
  proposeMindPatch: notConnected,
  async applyMindPatch(wsId, patchId) {
    await applyMindAiPatch(wsId, patchId);
  },
  discardMindPatch: notConnected,
} satisfies Pick<
  WorldsDataSource,
  | 'listMindBoards'
  | 'createMindBoard'
  | 'getMindBoard'
  | 'proposeMindPatch'
  | 'applyMindPatch'
  | 'discardMindPatch'
>;
