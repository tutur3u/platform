'use client';
import { Eye } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { CallState } from '../lib/call-state';
import type { MeetSignalingStatus } from '../lib/signaling';
import {
  CallSecurityStatus,
  CallStatusCluster,
  statusIconClass,
  statusPillClass,
} from './call-status-cluster';
import { CallTimers } from './call-clock';
import { CallTopBarConnection } from './call-top-bar';
import { MeetAiStatus } from './meet-ai-status';
import { MeetingInfoButton } from './meeting-info-dialog';
import { MeetingStatus } from './meeting-title';
import { MeetingRoomTime } from './room-time-details';

/**
 * The status cluster at the leading edge of the call bar: meeting info,
 * connection security or recovery, presence-only mode, recording, the AI
 * badge, the live transcript notice (`status`) and the clocks. Each item
 * appears only while its state holds. Phones keep the states that change and
 * reach meeting info from More, so the controls keep their room.
 */
export function CallHeader({
  meetingId,
  title,
  canManage,
  renameRestricted,
  onRenamed,
  solo,
  state,
  connection,
  onRetry,
  status,
}: {
  meetingId: string;
  title: string;
  canManage: boolean;
  renameRestricted?: boolean;
  onRenamed: (title: string) => void;
  solo: boolean;
  state: CallState;
  connection: MeetSignalingStatus;
  onRetry: () => void;
  /** The live transcript notice and the mounted dialogs, from the header controls. */
  status: ReactNode;
}) {
  const t = useTranslations('meet.call');
  const presenceOnly = state.settings.transport === 'presence';
  return (
    <CallStatusCluster title={title}>
      {/* What people must always know: recorded, AI listening, transcribed,
          or connection lost. These never give up their room. */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <MeetingStatus recording={state.recording.state === 'recording'} />
        <MeetAiStatus className="max-sm:hidden" meetingId={meetingId} />
        {status}
        <CallTopBarConnection status={connection} onRetry={onRetry} />
      </div>
      {/* The rest wraps out of sight when room runs out, last item first:
          the shield, then meeting info, presence-only and the clocks. */}
      <div
        className="flex h-9 min-w-0 flex-1 flex-wrap content-start items-center gap-1.5 overflow-hidden pointer-coarse:h-11 sm:gap-2"
        data-slot="call-status-optional"
      >
        <CallTimers align="start" meetingId={meetingId} state={state} />
        {presenceOnly && (
          <output
            aria-label={t('presence_only')}
            className={`${statusPillClass} max-sm:hidden`}
          >
            <Eye aria-hidden="true" className={statusIconClass} />
            <span className="max-xl:sr-only">{t('presence_only')}</span>
          </output>
        )}
        {/* Stays mounted on phones: More's Meeting info tile opens it. */}
        <div className="contents max-sm:hidden">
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
        </div>
        <CallSecurityStatus
          className="max-sm:hidden"
          connected={connection === 'open'}
        />
      </div>
    </CallStatusCluster>
  );
}
