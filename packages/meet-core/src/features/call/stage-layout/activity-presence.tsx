'use client';

import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import {
  PresenceAvatar,
  PresenceTooltip,
  PresenceTooltipBody,
  usePresenceLabel,
} from './presence-avatar';

export interface ActivityPresencePerson {
  userId: string;
  displayName: string;
  avatarUrl?: string;
  /** Server-set anonymous guest flag; the tooltip labels the person "Guest". */
  guest?: boolean;
  /** True when this participant is currently following a leader in the activity. */
  following?: boolean;
  /** Activity title shown in dock tooltips when aggregating across activities. */
  activityTitle?: string;
}

const MAX_AVATARS = 4;

/**
 * Consistent live presence avatar row shown in every activity pane header.
 * Mirrors the shared document's avatar stack with semantic tokens only.
 */
export function ActivityPresenceRow({
  activityId,
  people,
  compact = false,
  className,
}: {
  activityId: string;
  people: readonly ActivityPresencePerson[];
  compact?: boolean;
  className?: string;
}) {
  const t = useTranslations('meet.call.stage_layout');
  const label = usePresenceLabel();
  if (!people.length) return null;
  const visible = people.slice(0, MAX_AVATARS);
  const hidden = people.slice(MAX_AVATARS);
  return (
    <ul
      data-activity-presence={activityId}
      aria-label={t('presence_in_activity', { count: people.length })}
      // Fixed-height row of fixed-size items: each item is a flex box, so no
      // line box or font size can shift an avatar off the shared centre line.
      className={cn(
        'flex shrink-0 items-center -space-x-1.5',
        compact ? 'h-5' : 'h-6',
        className
      )}
    >
      {visible.map((person) => (
        <li key={person.userId} className="flex shrink-0">
          <PresenceAvatar
            person={person}
            className={cn(
              compact ? 'size-5' : 'size-6',
              'border-2 border-card',
              person.following && 'ring-1 ring-foreground/30'
            )}
          />
        </li>
      ))}
      {hidden.length > 0 && (
        <li className="flex shrink-0">
          <PresenceTooltip
            label={hidden.map((person) => label(person)).join(', ')}
            content={<PresenceList people={hidden} />}
            className={cn(
              compact ? 'size-5' : 'size-6',
              'grid place-items-center border-2 border-card bg-muted px-1 font-medium text-[10px] text-muted-foreground leading-none'
            )}
          >
            +{hidden.length}
          </PresenceTooltip>
        </li>
      )}
    </ul>
  );
}

function PresenceList({
  people,
  withActivity = false,
}: {
  people: readonly ActivityPresencePerson[];
  withActivity?: boolean;
}) {
  return (
    <span className="grid gap-1.5">
      {people.map((person) => (
        <PresenceTooltipBody
          key={person.userId}
          person={person}
          withActivity={withActivity}
        />
      ))}
    </span>
  );
}

/**
 * Compact presence indicator on the Activities dock trigger showing who is
 * currently inside open activities. The avatars sit inside the trigger
 * button, so they show tooltips on hover while the trigger keeps focus and
 * announces the count.
 */
export function ActivityDockPresence({
  people,
}: {
  people: readonly ActivityPresencePerson[];
}) {
  const t = useTranslations('meet.call.stage_layout');
  if (!people.length) return null;
  const visible = people.slice(0, 3);
  const hidden = people.slice(3);
  return (
    <span
      data-activities-dock-presence=""
      aria-label={t('dock_presence_count', { count: people.length })}
      className="hidden items-center -space-x-1.5 md:inline-flex"
    >
      {visible.map((person) => (
        <PresenceAvatar
          key={person.userId}
          person={person}
          interactive={false}
          withActivity
          side="top"
          className="size-5 border border-background"
          fallbackClassName="text-[9px]"
        />
      ))}
      {hidden.length > 0 && (
        <PresenceTooltip
          label=""
          interactive={false}
          side="top"
          content={<PresenceList people={hidden} withActivity />}
          className="grid size-5 place-items-center border border-background bg-muted px-1 font-medium text-[9px] text-muted-foreground"
        >
          +{hidden.length}
        </PresenceTooltip>
      )}
    </span>
  );
}
