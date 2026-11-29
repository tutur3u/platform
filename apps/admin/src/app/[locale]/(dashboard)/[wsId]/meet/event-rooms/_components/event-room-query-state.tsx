'use client';

import { ShieldAlert, TriangleAlert } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { useTranslations } from 'next-intl';
import { isEventRoomAccessError } from '../_lib/event-room-queries';

/** Settled failure for an event room query: denied or retryable error. */
export function EventRoomQueryError({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  const t = useTranslations('meet-event-rooms');
  if (isEventRoomAccessError(error))
    return (
      <Empty
        announce
        dashed
        headingLevel={2}
        icon={ShieldAlert}
        title={t('forbidden_title')}
        description={t('forbidden_description')}
      />
    );
  return (
    <Empty
      announce
      dashed
      icon={TriangleAlert}
      title={t('load_failed')}
      action={
        <Button variant="outline" onClick={onRetry}>
          {t('retry')}
        </Button>
      }
    />
  );
}
