'use client';

import { useTranslations } from 'next-intl';
import {
  type PresenceAvatarPerson,
  PresenceTooltip,
  PresenceTooltipBody,
  usePresenceLabel,
} from '../stage-layout/presence-avatar';

/**
 * Tile-corner chip naming the activity a participant is in. It is a focusable
 * tooltip trigger so hover and keyboard focus both reveal who is there.
 */
export function ParticipantActivityChip({
  badge,
  person,
}: {
  badge: { title: string; following?: boolean };
  person: Pick<PresenceAvatarPerson, 'displayName' | 'guest'>;
}) {
  const t = useTranslations('meet.call');
  const label = usePresenceLabel();
  const text = badge.following
    ? t('stage_layout.following_badge', { activity: badge.title })
    : badge.title;
  const presence: PresenceAvatarPerson = {
    ...person,
    following: badge.following,
    activityTitle: badge.title,
  };
  return (
    <PresenceTooltip
      label={label(presence, true)}
      content={<PresenceTooltipBody person={presence} withActivity />}
      // oxlint-disable-next-line shadcn/no-arbitrary-values -- pin-2c follow-up: design-preserving refactor
      className="absolute top-1.5 left-1.5 z-10 block max-w-[calc(100%-3rem)] truncate border border-border/70 bg-background/85 px-2 py-0.5 font-medium text-[11px] text-foreground backdrop-blur-sm"
    >
      <span data-participant-activity={badge.title}>{text}</span>
    </PresenceTooltip>
  );
}
