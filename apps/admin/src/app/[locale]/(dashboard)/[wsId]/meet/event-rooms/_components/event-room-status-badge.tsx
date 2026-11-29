'use client';

import type { MeetEventRoom } from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { Badge } from '@tuturuuu/ui/badge';
import { useTranslations } from 'next-intl';

export function EventRoomStatusBadge({
  room,
}: {
  room: Pick<MeetEventRoom, 'archivedAt' | 'joinsEnabled'>;
}) {
  const t = useTranslations('meet-event-rooms');
  if (room.archivedAt !== null)
    return <Badge variant="secondary">{t('status_archived')}</Badge>;
  if (!room.joinsEnabled)
    return <Badge variant="warning">{t('status_paused')}</Badge>;
  return <Badge variant="success">{t('status_active')}</Badge>;
}
