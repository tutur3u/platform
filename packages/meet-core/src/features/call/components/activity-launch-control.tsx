'use client';

import { Magnet, Navigation } from '@tuturuuu/icons';
import type { MeetRoomView } from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { ButtonGroup, ButtonGroupItem } from '@tuturuuu/ui/button-group';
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
  const groupVariant = active ? 'default' : 'outline';
  const openLabel = t('activities.open_named', { name: label });
  if (!canGuide)
    return (
      <Button
        type="button"
        size="sm"
        variant={groupVariant}
        shape="pill"
        className="pointer-coarse:h-11"
        aria-label={openLabel}
        onClick={() => onOpen()}
      >
        {t('activities.open')}
      </Button>
    );
  return (
    <ButtonGroup
      variant={groupVariant}
      aria-label={label}
      className="pointer-coarse:h-auto"
    >
      <ButtonGroupItem
        type="button"
        groupVariant={groupVariant}
        // The outline group's border sits outside its items, so each item
        // sets its own touch size instead of inheriting the group height.
        className="pointer-coarse:h-11"
        aria-label={openLabel}
        onClick={() => onOpen()}
      >
        {t('activities.open')}
      </ButtonGroupItem>
      <DropdownMenu modal={false}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <ButtonGroupItem
                type="button"
                groupVariant={groupVariant}
                icon
                className="pointer-coarse:size-11"
                aria-label={t('activities.follow_summon_named', {
                  name: label,
                })}
              >
                <Navigation aria-hidden="true" className="size-4" />
              </ButtonGroupItem>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{t('follow.title')}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent
          align="end"
          sideOffset={8}
          collisionPadding={16}
          className="min-w-56 shadow-elevation-3"
        >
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
    </ButtonGroup>
  );
}
