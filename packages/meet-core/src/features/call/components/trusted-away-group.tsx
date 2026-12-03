'use client';
import { UserMinus } from '@tuturuuu/icons';
import type { MeetApprovedParticipant } from '@tuturuuu/realtime/meet';
import { Avatar, AvatarFallback, AvatarImage } from '@tuturuuu/ui/avatar';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { meetParticipantName } from '../lib/participant-identity';
import { personInitial } from '../lib/person-initials';
import { AttendeeGroup } from './attendee-group';
import { ParticipantIdentityBadge } from './participant-identity-badge';

/**
 * Trusted attendees who are not in the call, dimmed below the people who are.
 * They rejoin without the lobby until the host stops trusting them. The
 * roster's focus keeper moves focus on once the room confirms a row is gone.
 */
export function TrustedAwayGroup({
  people,
  onForget,
}: {
  people: MeetApprovedParticipant[];
  onForget: (userId: string) => void;
}) {
  const t = useTranslations('meet.call');
  if (!people.length) return null;
  return (
    <AttendeeGroup
      id="people-group-away"
      label={t('people_panel.group_away')}
      count={people.length}
    >
      {people.map((person) => {
        const name = meetParticipantName(person.displayName, person);
        return (
          <li
            key={person.userId}
            data-away-row=""
            className="flex min-h-12 items-center gap-3 rounded-lg px-2 py-1.5 [contain-intrinsic-size:auto_3rem] [content-visibility:auto] hover:bg-muted/60"
          >
            <span className="flex shrink-0 opacity-60">
              <Avatar className="size-8 shrink-0">
                <AvatarImage src={person.avatarUrl} alt="" />
                <AvatarFallback>
                  {personInitial(person.displayName)}
                </AvatarFallback>
              </Avatar>
            </span>
            <span className="grid min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-sm">
                <span className="truncate">{name}</span>
                <ParticipantIdentityBadge participant={person} />
              </span>
              <span className="truncate text-muted-foreground text-xs">
                {t('people_panel.trusted')}
              </span>
            </span>
            <Button
              type="button"
              variant="muted"
              size="icon"
              className="size-8 shrink-0 pointer-coarse:size-11"
              aria-label={`${t('forget_approval')}: ${name}`}
              title={t('forget_approval')}
              onClick={() => onForget(person.userId)}
            >
              <UserMinus className="size-4" />
            </Button>
          </li>
        );
      })}
    </AttendeeGroup>
  );
}
