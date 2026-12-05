'use client';

import { CreateBoardAnywhereDialog } from '@tuturuuu/tasks-ui/tu-do/boards/create-board-anywhere-dialog';
import { Empty } from '@tuturuuu/ui/empty';
import { useTranslations } from 'next-intl';

export function TasksBoardEmpty({ wsId }: { wsId: string }) {
  const t = useTranslations('ws-task-boards.empty');

  return (
    <Empty
      action={<CreateBoardAnywhereDialog currentWorkspaceId={wsId} />}
      announce
      description={t('description')}
      headingLevel={2}
      title={t('title')}
    />
  );
}
