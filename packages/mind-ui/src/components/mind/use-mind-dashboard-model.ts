'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  archiveMindBoard,
  getMindBoardGraphSnapshot,
  listMindAiPatches,
  listMindBoards,
  type SaveMindGraphPayload,
  saveMindGraph,
  updateMindBoard,
} from '@tuturuuu/internal-api/mind';
import { useState } from 'react';
import { useMindHostAdapter } from '../../host-adapter';
import { buildMindWorkspaceHref } from '../../routes';

export type MindDashboardProps = {
  basePath?: string;
  hiveHref?: string;
  initialBoardId?: string;
  mindPrefix?: string;
  workspaceSlug?: string;
  wsId: string;
};

export function useMindDashboardModel({
  basePath,
  hiveHref,
  initialBoardId,
  mindPrefix,
  workspaceSlug,
  wsId,
}: MindDashboardProps) {
  const adapter = useMindHostAdapter();
  const queryClient = useQueryClient();
  const resolvedBasePath = basePath ?? adapter.basePath;
  const selectedBoardId = initialBoardId ?? null;
  const [aiOpen, setAiOpen] = useState(false);
  const [horizon, setHorizon] = useState('all');
  const [queuedAiPrompt, setQueuedAiPrompt] = useState<{
    id: string;
    prompt: string;
  } | null>(null);
  const [snapshotRefreshVersion, setSnapshotRefreshVersion] = useState(0);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const boardsQuery = useQuery({
    queryFn: () => listMindBoards({ workspaceId: wsId }),
    queryKey: ['mind', 'boards', wsId],
  });
  const boards = boardsQuery.data?.boards ?? [];
  const boardLoadFailed = boardsQuery.isError;
  const hasNoBoards =
    !boardLoadFailed && !boardsQuery.isLoading && boards.length === 0;
  const activeBoardId = selectedBoardId ?? null;
  const workspaceHref = buildMindWorkspaceHref({
    basePath: resolvedBasePath,
    mindPrefix,
    workspaceSlug: workspaceSlug ?? wsId,
  });
  const snapshotQuery = useQuery({
    enabled: !!activeBoardId,
    queryFn: () => getMindBoardGraphSnapshot(wsId, activeBoardId ?? ''),
    queryKey: ['mind', 'graph', wsId, activeBoardId],
  });
  const patchesQuery = useQuery({
    enabled: !!activeBoardId,
    queryFn: () => listMindAiPatches(wsId, activeBoardId ?? ''),
    queryKey: ['mind', 'patches', wsId, activeBoardId],
  });
  const snapshot = snapshotQuery.data;
  const patches = patchesQuery.data?.patches ?? [];
  const saveGraphMutation = useMutation({
    mutationFn: (payload: SaveMindGraphPayload) =>
      saveMindGraph(wsId, activeBoardId ?? '', payload),
    onSuccess: (nextSnapshot) => {
      queryClient.setQueryData(
        ['mind', 'graph', wsId, activeBoardId],
        nextSnapshot
      );
      queryClient.invalidateQueries({ queryKey: ['mind', 'boards', wsId] });
    },
  });
  const updateBoardMutation = useMutation({
    mutationFn: (title: string) =>
      updateMindBoard(wsId, activeBoardId ?? '', { title }),
    onSuccess: (response) => {
      queryClient.setQueryData(
        ['mind', 'graph', wsId, activeBoardId],
        (current: typeof snapshot | undefined) =>
          current
            ? {
                ...current,
                board: {
                  ...current.board,
                  ...response.board,
                },
              }
            : current
      );
      queryClient.invalidateQueries({ queryKey: ['mind', 'boards', wsId] });
    },
  });
  const deleteBoardMutation = useMutation({
    mutationFn: () => archiveMindBoard(wsId, activeBoardId ?? ''),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mind', 'boards', wsId] });
      queryClient.removeQueries({
        queryKey: ['mind', 'graph', wsId, activeBoardId],
      });
      adapter.push(workspaceHref);
    },
  });

  return {
    activeBoardId,
    aiOpen,
    boardActionPending:
      updateBoardMutation.isPending || deleteBoardMutation.isPending,
    boardLoadFailed,
    boardsCount: boards.length,
    boardsLoading: boardsQuery.isLoading,
    hasNoBoards,
    hiveHref: hiveHref ?? (resolvedBasePath ? adapter.labsHref : undefined),
    horizon,
    mindPrefix,
    onDeleteBoard: () => deleteBoardMutation.mutateAsync(),
    onHorizonChange: setHorizon,
    onRefreshSnapshot: () => setSnapshotRefreshVersion((value) => value + 1),
    onRenameBoard: (title: string) => updateBoardMutation.mutateAsync(title),
    onRetryBoards: () => void boardsQuery.refetch(),
    onRetryPatches: () => void patchesQuery.refetch(),
    onRetrySnapshot: () => void snapshotQuery.refetch(),
    onSave: (payload: SaveMindGraphPayload) =>
      saveGraphMutation.mutateAsync(payload),
    onSelectedTagsChange: setSelectedTags,
    onSmartPrompt: (prompt: string) => {
      setAiOpen(true);
      setQueuedAiPrompt({ id: crypto.randomUUID(), prompt });
    },
    onToggleAi: () => setAiOpen((value) => !value),
    patches,
    patchesError: patchesQuery.isError,
    queuedAiPrompt,
    resolvedBasePath,
    retryingPatches: patchesQuery.isFetching,
    saving: saveGraphMutation.isPending,
    selectedTags,
    snapshot,
    snapshotLoadFailed: snapshotQuery.isError,
    snapshotRefreshVersion,
    workspaceSlug,
    wsId,
  };
}

export type MindDashboardModel = ReturnType<typeof useMindDashboardModel>;
