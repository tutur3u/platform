'use client';

import { Magnet, Navigation } from '@tuturuuu/icons';
import type { MeetRoomView } from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import type { RoomNavigation } from '../hooks/use-room-navigation';

export type ActivityNavigation = Pick<
  RoomNavigation,
  'allowed' | 'others' | 'paused' | 'summon'
> & {
  /** Opens the Follow & Summon panel with this activity as the destination. */
  openPanel: (
    view?: MeetRoomView,
    returnFocus?: HTMLButtonElement | null
  ) => void;
  reveal: (
    activityId: string,
    options?: { label?: string; broadcast?: boolean }
  ) => void;
  /** Optional coordinated host launch that prompts for only/alongside before summoning. */
  revealForRoom?: (activityId: string, label: string) => void;
};

/**
 * Local launch, plus Follow & Summon for the same activity: a one-step
 * Bring everyone here, or the full panel with the activity as the
 * destination. Only hosts and co-hosts (`allowed`) with someone to move
 * get the menu.
 */
export function ActivityLaunchControl({
  label,
  onOpen,
  onBringEveryone,
  view,
  navigation,
  active = true,
}: {
  label: string;
  onOpen: (afterClose?: () => void) => void;
  onBringEveryone?: () => void;
  view: MeetRoomView | null;
  navigation: ActivityNavigation;
  /** Fills the control for an activity that is open; others stay outlined. */
  active?: boolean;
}) {
  const t = useTranslations('meet.call');
  const pausedId = useId();
  const canGuide = !!view && navigation.allowed && !!navigation.others.length;
  const open = (
    <Button
      type="button"
      size="sm"
      variant={active ? 'default' : 'outline'}
      className={canGuide ? 'rounded-l-full rounded-r-none' : 'rounded-full'}
      aria-label={t('activities.open_named', { name: label })}
      onClick={() => onOpen()}
    >
      {t('activities.open')}
    </Button>
  );
  if (!canGuide) return open;
  return (
    <div className="inline-flex" role="group" aria-label={label}>
      {open}
      <DropdownMenu modal={false}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant={active ? 'default' : 'outline'}
                className="w-9 rounded-l-none rounded-r-full border-l border-primary-foreground/20 px-0"
                aria-label={t('activities.follow_summon_named', {
                  name: label,
                })}
              >
                <Navigation aria-hidden="true" className="size-4" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{t('follow.title')}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end">
          {navigation.paused && (
            <DropdownMenuLabel id={pausedId} variant="hint">
              {t('navigation.rate_limited')}
            </DropdownMenuLabel>
          )}
          <DropdownMenuItem
            disabled={navigation.paused}
            aria-describedby={navigation.paused ? pausedId : undefined}
            onSelect={() => {
              if (onBringEveryone) {
                onBringEveryone();
                return;
              }
              navigation.summon('everyone', view);
              onOpen();
            }}
          >
            <Magnet aria-hidden="true" className="size-4" />
            {t('activities.bring_everyone')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => onOpen(() => navigation.openPanel(view))}
          >
            <Navigation aria-hidden="true" className="size-4" />
            {t('activities.follow_summon_more')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
