'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createMindBoard, listMindBoards } from '@tuturuuu/internal-api/mind';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useMindHostAdapter } from '../../host-adapter';
import { buildMindBoardHref } from '../../routes';

type UseMindBoardLibraryOptions = {
  basePath?: string;
  mindPrefix?: string;
  workspaceSlug: string;
  wsId: string;
};

export function useMindBoardLibrary({
  basePath,
  mindPrefix,
  workspaceSlug,
  wsId,
}: UseMindBoardLibraryOptions) {
  const t = useTranslations('mind');
  const adapter = useMindHostAdapter();
  const queryClient = useQueryClient();

  const boardsQuery = useQuery({
    queryFn: () => listMindBoards({ workspaceId: wsId }),
    queryKey: ['mind', 'boards', wsId],
  });

  const navigateToBoard = (boardId: string) => {
    adapter.push(
      buildMindBoardHref({
        basePath: basePath ?? adapter.basePath,
        boardId,
        mindPrefix,
        workspaceSlug,
      })
    );
  };

  const createBoardMutation = useMutation({
    mutationFn: (title: string) =>
      createMindBoard({ defaultHorizon: 'year', title }, { workspaceId: wsId }),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['mind', 'boards', wsId] });
      navigateToBoard(response.board.id);
    },
    onError: () => toast.error(t('ai.errorTitle')),
  });

  return {
    boards: boardsQuery.data?.boards ?? [],
    creating: createBoardMutation.isPending,
    error: boardsQuery.isError,
    loading: boardsQuery.isLoading,
    onCreateBoard: (title: string) => createBoardMutation.mutateAsync(title),
    onRetry: () => void boardsQuery.refetch(),
    onSelectBoard: navigateToBoard,
  };
}
