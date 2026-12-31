'use client';

import { CreateBoardAnywhereDialog } from '@tuturuuu/tasks-ui/tu-do/boards/create-board-anywhere-dialog';
import { Empty } from '@tuturuuu/ui/empty';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';

/**
 * A page loaded before anyone looked at it gets no new board. Once the person
 * sees it, it loads again, and then the server makes the workspace's board.
 */
function useLoadAgainOnceSeen(loadedAhead: boolean) {
  useEffect(() => {
    if (!loadedAhead) return;
    const whenSeen = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', whenSeen);
      window.location.reload();
    };
    document.addEventListener('visibilitychange', whenSeen);
    // The person may have come while it was loading.
    whenSeen();
    return () => document.removeEventListener('visibilitychange', whenSeen);
  }, [loadedAhead]);
}

export function TasksBoardEmpty({
  loadedAhead = false,
  mayCreate = true,
  wsId,
}: {
  /** The server left the board out because nobody had seen the page yet. */
  loadedAhead?: boolean;
  /** Whether this person may create boards in the workspace. */
  mayCreate?: boolean;
  wsId: string;
}) {
  const t = useTranslations('ws-task-boards.empty');
  useLoadAgainOnceSeen(loadedAhead);

  return (
    <Empty
      action={
        mayCreate ? (
          <CreateBoardAnywhereDialog currentWorkspaceId={wsId} />
        ) : undefined
      }
      announce
      description={t(mayCreate ? 'description' : 'ask_for_access')}
      headingLevel={2}
      title={t('title')}
    />
  );
}
