'use client';

import { Avatar, AvatarFallback, AvatarImage } from '@tuturuuu/ui/avatar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

/** Shared hover/focus delay for every presence tooltip in a room. */
export const PRESENCE_TOOLTIP_DELAY_MS = 300;

/**
 * The fields a presence tooltip may show. Built only from the room presence
 * broadcast, which carries no email or account identifier, so the tooltip
 * cannot disclose either.
 */
export interface PresenceAvatarPerson {
  displayName: string;
  avatarUrl?: string;
  /** Server-set flag for an anonymous guest without a Tuturuuu account. */
  guest?: boolean;
  following?: boolean;
  activityTitle?: string;
}

export function usePresenceLabel() {
  const t = useTranslations('meet.call.stage_layout');
  return (person: PresenceAvatarPerson, withActivity = false) => {
    const name = person.following
      ? t('following_in_activity', { name: person.displayName })
      : person.displayName;
    return [
      name,
      person.guest ? t('presence_guest') : null,
      withActivity ? person.activityTitle : null,
    ]
      .filter(Boolean)
      .join(' · ');
  };
}

export function PresenceTooltipBody({
  person,
  withActivity = false,
}: {
  person: PresenceAvatarPerson;
  withActivity?: boolean;
}) {
  const t = useTranslations('meet.call.stage_layout');
  const secondary = [
    person.guest ? t('presence_guest') : null,
    withActivity ? person.activityTitle : null,
  ].filter(Boolean);
  return (
    <span className="grid gap-0.5" data-presence-tooltip="">
      <span className="font-medium">
        {person.following
          ? t('following_in_activity', { name: person.displayName })
          : person.displayName}
      </span>
      {secondary.length > 0 && (
        <span className="text-muted-foreground">{secondary.join(' · ')}</span>
      )}
    </span>
  );
}

/**
 * One presence avatar with a Tooltip naming the person. `interactive` renders
 * a focusable button so keyboard focus opens the tooltip; pass `false` only
 * where the avatar sits inside another control, which then owns focus and
 * the accessible name.
 */
export function PresenceAvatar({
  person,
  className,
  fallbackClassName,
  interactive = true,
  withActivity = false,
  side = 'bottom',
}: {
  person: PresenceAvatarPerson;
  className?: string;
  fallbackClassName?: string;
  interactive?: boolean;
  withActivity?: boolean;
  side?: 'top' | 'bottom' | 'left' | 'right';
}) {
  const label = usePresenceLabel()(person, withActivity);
  const avatar = (
    <Avatar className={cn('size-6', className)}>
      {person.avatarUrl && <AvatarImage src={person.avatarUrl} alt="" />}
      <AvatarFallback
        // oxlint-disable-next-line shadcn/no-arbitrary-values, shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
        className={cn('font-medium text-[10px]', fallbackClassName)}
      >
        {Array.from(person.displayName)[0]?.toLocaleUpperCase() ?? '?'}
      </AvatarFallback>
    </Avatar>
  );
  return (
    <PresenceTooltip
      label={label}
      interactive={interactive}
      side={side}
      content={
        <PresenceTooltipBody person={person} withActivity={withActivity} />
      }
    >
      {avatar}
    </PresenceTooltip>
  );
}

/** Tooltip trigger shared by presence avatars and presence chips. */
export function PresenceTooltip({
  label,
  content,
  children,
  interactive = true,
  side = 'bottom',
  className,
}: {
  label: string;
  content: ReactNode;
  children: ReactNode;
  interactive?: boolean;
  side?: 'top' | 'bottom' | 'left' | 'right';
  className?: string;
}) {
  return (
    <Tooltip delayDuration={PRESENCE_TOOLTIP_DELAY_MS}>
      <TooltipTrigger asChild>
        {interactive ? (
          <button
            type="button"
            aria-label={label}
            data-presence-avatar=""
            className={cn(
              'inline-flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background',
              className
            )}
          >
            {children}
          </button>
        ) : (
          <span
            aria-hidden="true"
            data-presence-avatar=""
            className={cn('inline-flex rounded-full', className)}
          >
            {children}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent side={side}>{content}</TooltipContent>
    </Tooltip>
  );
}
