'use client';

import { Navigation } from '@tuturuuu/icons';
import type { MeetRoomView } from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useTranslations } from 'next-intl';
import type { RoomNavigation } from '../hooks/use-room-navigation';

export type ActivityNavigation = Pick<RoomNavigation, 'allowed' | 'others'> & {
  /** Opens the Follow & Summon panel with this activity as the destination. */
  openPanel: (
    view?: MeetRoomView,
    returnFocus?: HTMLButtonElement | null
  ) => void;
  reveal: (activityId: string) => void;
};

/**
 * Local launch, plus the one way into Follow & Summon for the same activity:
 * it opens the activity here, then the panel with it as the destination.
 */
export function ActivityLaunchControl({
  label,
  onOpen,
  view,
  navigation,
}: {
  label: string;
  onOpen: (afterClose?: () => void) => void;
  view: MeetRoomView | null;
  navigation: ActivityNavigation;
}) {
  const t = useTranslations('meet.call');
  const canGuide = !!view && navigation.allowed && !!navigation.others.length;
  const open = (
    <Button
      type="button"
      size="sm"
      className={canGuide ? 'rounded-l-full rounded-r-none' : 'rounded-full'}
      aria-label={t('activities.open_named', { name: label })}
      onClick={() => onOpen()}
    >
      {t('activities.open')}
    </Button>
  );
  if (!canGuide) return open;
  const summonLabel = t('activities.follow_summon_named', { name: label });
  return (
    <div className="inline-flex" role="group" aria-label={label}>
      {open}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="sm"
            className="w-9 rounded-l-none rounded-r-full border-l border-primary-foreground/20 px-0"
            aria-label={summonLabel}
            onClick={() => onOpen(() => navigation.openPanel(view))}
          >
            <Navigation aria-hidden="true" className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t('follow.title')}</TooltipContent>
      </Tooltip>
    </div>
  );
}
