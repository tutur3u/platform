'use client';

import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { useTranslations } from 'next-intl';

export function TaskBoardLoadError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('ws-task-boards');
  const common = useTranslations('common');

  return (
    <Empty
      headingLevel={2}
      title={<span role="alert">{t('load_error')}</span>}
      action={
        <Button onClick={onRetry} type="button" variant="outline">
          {common('retry')}
        </Button>
      }
    />
  );
}
