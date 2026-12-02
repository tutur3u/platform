'use client';
import {
  AudioLines,
  Hand,
  Mic,
  MicOff,
  Video,
  VideoOff,
} from '@tuturuuu/icons';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { Avatar, AvatarFallback, AvatarImage } from '@tuturuuu/ui/avatar';
import { Badge } from '@tuturuuu/ui/badge';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { HTMLAttributes, ReactNode } from 'react';
import { meetParticipantName } from '../lib/participant-identity';
import { personInitial } from '../lib/person-initials';
import { ParticipantIdentityBadge } from './participant-identity-badge';

function StatusIcon({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      title={label}
      className={cn(
        'grid size-6 shrink-0 place-items-center text-muted-foreground [&_svg]:size-4',
        className
      )}
    >
      {children}
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * One person in the roster: who they are, where they are in the call, and
 * their hand, speaking and media state. `actions` is the row's menu, present
 * only for people the viewer may manage.
 */
export function ParticipantRow({
  person,
  isSelf,
  speaking,
  handRaised,
  showMedia,
  location,
  trusted = false,
  actions,
  rowProps,
}: {
  person: MeetRealtimePresence;
  isSelf: boolean;
  speaking: boolean;
  handRaised: boolean;
  /** False in presence-only rooms, which carry no media. */
  showMedia: boolean;
  /** Where the person is: following someone or inside an activity. */
  location?: string;
  /** On the host's trusted list, so they rejoin without the lobby. */
  trusted?: boolean;
  actions?: ReactNode;
  rowProps?: HTMLAttributes<HTMLLIElement>;
}) {
  const t = useTranslations('meet.call');
  const name = meetParticipantName(person.displayName, person);
  const role =
    person.role === 'host'
      ? t('people_panel.host')
      : person.canManageParticipants
        ? t('people_panel.cohost')
        : person.roomAdmin
          ? t('people_panel.room_admin')
          : null;
  const detail = [role, trusted ? t('people_panel.trusted') : null, location]
    .filter(Boolean)
    .join(' · ');
  // Viewers cannot publish, so their media state says nothing.
  const media = showMedia && person.role !== 'viewer';

  return (
    <li
      {...rowProps}
      className="group flex min-h-12 items-center gap-3 rounded-lg px-2 py-1.5 outline-none [contain-intrinsic-size:auto_3rem] [content-visibility:auto] hover:bg-muted/60 focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <Avatar
        className={cn(
          // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
          'size-8 shrink-0 ring-offset-2 ring-offset-background transition-shadow',
          // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
          speaking && 'ring-2 ring-dynamic-green'
        )}
      >
        <AvatarImage src={person.avatarUrl} alt="" />
        <AvatarFallback>{personInitial(person.displayName)}</AvatarFallback>
      </Avatar>
      <span className="grid min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5 text-sm">
          <span className="truncate font-medium">{name}</span>
          {isSelf && (
            // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
            <Badge variant="outline" className="shrink-0 px-1.5 py-0">
              {t('you')}
            </Badge>
          )}
          <ParticipantIdentityBadge participant={person} />
        </span>
        {detail && (
          <span className="truncate text-muted-foreground text-xs">
            {detail}
          </span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-0.5">
        {handRaised && (
          <StatusIcon label={t('hand_raised')} className="text-dynamic-orange">
            <Hand />
          </StatusIcon>
        )}
        {speaking && (
          <StatusIcon
            label={t('people_panel.speaking')}
            className="text-dynamic-green"
          >
            <AudioLines />
          </StatusIcon>
        )}
        {media &&
          (person.media.audioEnabled ? (
            <StatusIcon label={t('people_panel.mic_on')}>
              <Mic />
            </StatusIcon>
          ) : (
            <StatusIcon
              label={t('microphone_muted')}
              className="text-dynamic-red"
            >
              <MicOff />
            </StatusIcon>
          ))}
        {media &&
          (person.media.videoEnabled ? (
            <StatusIcon label={t('people_panel.camera_on')}>
              <Video />
            </StatusIcon>
          ) : (
            <StatusIcon label={t('people_panel.camera_off')}>
              <VideoOff />
            </StatusIcon>
          ))}
        {actions}
      </span>
    </li>
  );
}
