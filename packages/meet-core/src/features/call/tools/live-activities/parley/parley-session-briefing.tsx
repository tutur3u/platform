'use client';

import type { MeetScenarioPublicCard } from '@tuturuuu/internal-api/meet-call';
import { Presentation } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import type { UseQueryResult } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { ToolAction } from '../../tool-ui';
import { ActivityEmpty, activityCardClass } from '../activity-kit';

/**
 * The session's locked scenario for hosts and co-hosts, loaded from the
 * server, with the action that shows its briefing to the room.
 */
export function ParleySessionBriefing({
  card,
  onShow,
}: {
  card: UseQueryResult<MeetScenarioPublicCard>;
  onShow: (card: MeetScenarioPublicCard) => void;
}) {
  const t = useTranslations('meet.call.live_activities.parley');
  if (card.isPending)
    return (
      <div className={activityCardClass} aria-busy>
        <span className="sr-only">{t('loading_briefing')}</span>
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-9 w-full" />
      </div>
    );
  if (card.isError)
    return (
      <div className="space-y-2">
        <ActivityEmpty>{t('briefing_unavailable')}</ActivityEmpty>
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => void card.refetch()}
        >
          {t('retry')}
        </Button>
      </div>
    );
  return (
    <div className={activityCardClass}>
      <p className="wrap-break-word text-balance font-semibold text-base">
        {card.data.title}
      </p>
      <ToolAction
        icon={Presentation}
        label={t('show_briefing')}
        variant="default"
        onClick={() => onShow(card.data)}
      />
    </div>
  );
}
