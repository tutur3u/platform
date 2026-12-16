'use client';
import { Eye } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import type { MeetSignalingStatus } from '../lib/signaling';
import { usePhoneChrome } from '../phone/use-phone-chrome';
import { CallTopBarConnection } from './call-top-bar';
import { MeetingInfoButton } from './meeting-info-dialog';
import { MeetingStatus } from './meeting-title';
import { PeopleRailHeaderSlot } from './people-rail-controls';
import { RoomMiraNotice } from './room-mira-notice';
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
  presenceOnly,
  solo,
  recording,
  connection,
  onRetry,
  privateMiraUsers,
  miraAcceptanceEventId,
  actions,
}: {
  meetingId: string;
  accountId?: string;
  title: string;
  canManage: boolean;
  renameRestricted?: boolean;
  onRenamed: (title: string) => void;
  presenceOnly: boolean;
  solo: boolean;
  recording: boolean;
  connection: MeetSignalingStatus;
  onRetry: () => void;
  /** People using Mira privately, listed in the Mira control. */
  privateMiraUsers?: ComponentProps<typeof RoomMiraNotice>['privateUsers'];
  miraAcceptanceEventId?: string;
  actions: ReactNode;
}) {
  const t = useTranslations('meet.call');
  const phone = usePhoneChrome();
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
        <MeetingStatus solo={solo} recording={recording} />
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
