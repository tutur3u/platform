'use client';

import {
  isTaskRememberLastBoardEnabled,
  TASK_DEFAULT_BOARD_ID_CONFIG_ID,
  TASK_REMEMBER_LAST_BOARD_CONFIG_ID,
} from '@tuturuuu/internal-api/users';
import {
  useUpdateUserWorkspaceConfig,
  useUserWorkspaceConfig,
} from '@tuturuuu/ui/hooks/use-user-workspace-config';
import { useCallback } from 'react';
import { announceTaskBoardSwitch } from './board-switch-transition';

/**
 * What goes with choosing a board, besides opening it: a board of this
 * workspace becomes the one that opens next time, unless the user turned that
 * off, and the board plays its entrance.
 */
export function useChooseTaskBoard(wsId: string) {
  const { data: rememberLastBoard } = useUserWorkspaceConfig(
    wsId,
    TASK_REMEMBER_LAST_BOARD_CONFIG_ID,
    'true'
  );
  const { mutate } = useUpdateUserWorkspaceConfig();
  const remembers = isTaskRememberLastBoardEnabled(rememberLastBoard);

  return useCallback(
    (boardId: string, boardWsId: string) => {
      if (remembers && boardWsId === wsId)
        mutate({
          configId: TASK_DEFAULT_BOARD_ID_CONFIG_ID,
          value: boardId,
          workspaceId: wsId,
        });
      announceTaskBoardSwitch(boardId);
    },
    [mutate, remembers, wsId]
  );
}
