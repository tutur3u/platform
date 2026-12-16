'use client';
import { Eye } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import type { CallState } from '../lib/call-state';
import type { MeetSignalingStatus } from '../lib/signaling';
import { usePhoneChrome } from '../phone/use-phone-chrome';
import { CallTopBarConnection } from './call-top-bar';
import { MeetingInfoButton } from './meeting-info-dialog';
import { MeetingStatus } from './meeting-title';
import { PeopleRailHeaderSlot } from './people-rail-controls';
import { RoomMiraNotice } from './room-mira-notice';
import { MeetingRoomTime } from './room-time-details';
import { topBarIconClass, topBarPillClass } from './top-bar-button';

/**
 * The call's top bar: the icon-only meeting info button, status indicators,
 * and room-wide controls on the right, all sharing one unified button primitive.
 */
export function CallHeader({
  meetingId,
  accountId,
  title,
  canManage,
  renameRestricted,
  onRenamed,
  solo,
  state,
  connection,
  onRetry,
  privateMiraUsers,
  actions,
}: {
  meetingId: string;
  accountId?: string;
  title: string;
  canManage: boolean;
  renameRestricted?: boolean;
  onRenamed: (title: string) => void;
  solo: boolean;
  /** Room mode, recording, time limit and the latest Mira on/off notice. */
  state: Pick<
    CallState,
    | 'settings'
    | 'recording'
    | 'chat'
    | 'roomExpiresAt'
    | 'maxRoomDurationSeconds'
  >;
  connection: MeetSignalingStatus;
  onRetry: () => void;
  /** People using Mira privately, listed in the Mira control. */
  privateMiraUsers?: ComponentProps<typeof RoomMiraNotice>['privateUsers'];
  actions: ReactNode;
}) {
  const t = useTranslations('meet.call');
  const phone = usePhoneChrome();
  const presenceOnly = state.settings.transport === 'presence';
  const miraAcceptanceEventId = state.chat.findLast(
    ({ notice }) => notice?.kind === 'mira.on' || notice?.kind === 'mira.off'
  )?.id;
  return (
    <header
      className={cn(
        'flex items-center justify-between gap-1.5 border-b px-2.5 py-2 sm:gap-2 sm:px-4',
        !phone && 'flex-wrap'
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
        <h1 className="sr-only">{title}</h1>
        <MeetingInfoButton
          meetingId={meetingId}
          title={title}
          canManage={canManage}
          renameRestricted={renameRestricted}
          onRenamed={onRenamed}
          solo={solo}
          presenceOnly={presenceOnly}
          roomTime={<MeetingRoomTime meetingId={meetingId} state={state} />}
        />
        {presenceOnly && (
          <output
            aria-label={t('presence_only')}
            className={cn(topBarPillClass, 'text-xs max-[379px]:hidden')}
          >
            <Eye aria-hidden="true" className={topBarIconClass} />
            <span className="max-sm:hidden">{t('presence_only')}</span>
          </output>
        )}
        <MeetingStatus recording={state.recording.state === 'recording'} />
        <CallTopBarConnection status={connection} onRetry={onRetry} />
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
        <PeopleRailHeaderSlot />
        {/* The one Mira control; it names who turned Mira on for the whole call. */}
        <RoomMiraNotice
          meetingId={meetingId}
          accountId={accountId}
          privateUsers={privateMiraUsers}
          acceptanceEventId={miraAcceptanceEventId}
        />
        {actions}
      </div>
    </header>
  );
}
