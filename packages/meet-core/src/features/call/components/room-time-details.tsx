'use client';

import type { MeetingWorkspaceTier } from '@tuturuuu/internal-api';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { useMeetingWorkspaceTier } from '../../meeting-ai/use-meeting-workspace-tier';
import type { CallState } from '../lib/call-state';
import {
  formatMeetingLimitDuration,
  type RoomCountdownDisplayState,
  resolveRoomCountdownState,
  shouldShowMeetingUpgradeHint,
} from '../lib/room-countdown-policy';
import { useMeetingTimeZone } from './meeting-local-time';
import {
  MeetingPlanPopoverDetails,
  MeetingUpgradeHintBanner,
} from './meeting-tier-badge';

/**
 * Ticks once a second while a deadline exists. `started` is when this device
 * first saw the deadline, so the countdown ring measures its own share of it.
 */
export function useRoomClock(deadline: number) {
  const hasDeadline = Number.isFinite(deadline);
  const [clock, setClock] = useState<{ started: number; now: number }>(() => {
    const now = Date.now();
    return { started: now, now };
  });
  useEffect(() => {
    if (!hasDeadline) return;
    const started = Date.now();
    setClock({ started, now: started });
    const timer = setInterval(
      () =>
        setClock((current) => ({ started: current.started, now: Date.now() })),
      1000
    );
    return () => clearInterval(timer);
  }, [deadline, hasDeadline]);
  return clock;
}

/** Plan, time left, limit and end time of the room. */
export function RoomTimeDetails({
  deadline,
  displayState,
  maxRoomDurationSeconds,
  plan,
  className,
}: {
  deadline: number;
  displayState: RoomCountdownDisplayState;
  maxRoomDurationSeconds?: number;
  plan?: MeetingWorkspaceTier | null;
  className?: string;
}) {
  const t = useTranslations('meet.call');
  const format = useFormatter();
  const timeZone = useMeetingTimeZone();
  const hasDeadline = Number.isFinite(deadline);
  const urgency =
    displayState.kind === 'visible' ? displayState.urgency : 'normal';
  const remainingSeconds =
    displayState.kind === 'unlimited' ? null : displayState.remainingSeconds;
  const minutes =
    remainingSeconds === null ? 0 : Math.ceil(remainingSeconds / 60);
  const remainingSummary =
    remainingSeconds === null
      ? t('room_time_unlimited')
      : remainingSeconds >= 3600
        ? t('room_time_left_hours', {
            hours: Math.floor(minutes / 60),
            minutes: minutes % 60,
          })
        : remainingSeconds > 0 && remainingSeconds < 60
          ? t('room_time_left_seconds', { seconds: remainingSeconds })
          : remainingSeconds > 0
            ? t('room_time_left_minutes', { minutes })
            : t('room_time_expired');

  const deadlineLabel = hasDeadline
    ? t('room_deadline', {
        time: timeZone
          ? format.dateTime(new Date(deadline), {
              timeZone,
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
              timeZoneName: 'short',
            })
          : '—',
      })
    : null;

  const limitParts = hasDeadline
    ? formatMeetingLimitDuration(maxRoomDurationSeconds)
    : null;
  const limitText = !hasDeadline
    ? t('room_time_limit_unlimited')
    : limitParts
      ? limitParts.unit === 'days'
        ? t('room_time_limit_days', { days: limitParts.value })
        : limitParts.unit === 'hours'
          ? t('room_time_limit_hours', { hours: limitParts.value })
          : t('room_time_limit_minutes', { minutes: limitParts.value })
      : null;

  return (
    <div
      className={cn('min-w-0 space-y-2.5 text-sm', className)}
      data-slot="room-countdown-details"
    >
      {plan && (
        <MeetingPlanPopoverDetails
          features={{
            transcription: plan.features.liveTranscription,
            mira: plan.features.mira,
            assessments: plan.features.liveAssessments,
          }}
          showUpgradeHint={false}
          tier={plan.tier}
          workspaceName={plan.workspaceName}
        />
      )}
      {plan && <div aria-hidden="true" className="h-px bg-border/70" />}
      <div className="space-y-1.5 rounded-lg bg-muted/50 px-3 py-2">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-muted-foreground text-xs">
            {t('room_time_remaining_label')}
          </span>
          <span
            className={cn(
              'font-medium text-xs tabular-nums',
              urgency === 'critical'
                ? 'text-destructive'
                : urgency === 'warning'
                  ? 'text-warning'
                  : 'text-foreground'
            )}
            data-slot="room-time-remaining"
          >
            {remainingSummary}
          </span>
        </div>
        {limitText && (
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-muted-foreground text-xs">
              {t('room_time_limit_label')}
            </span>
            <span className="font-medium text-foreground text-xs tabular-nums">
              {limitText}
            </span>
          </div>
        )}
        {deadlineLabel && (
          <p className="pt-0.5 text-muted-foreground text-xs">
            {deadlineLabel}
          </p>
        )}
      </div>
      {shouldShowMeetingUpgradeHint(plan?.tier) && <MeetingUpgradeHintBanner />}
    </div>
  );
}

/**
 * The room's time and plan for the Meeting info dialog. While an hour or more
 * is left the call bar shows no clock, so this is where the duration lives.
 */
export function MeetingRoomTime({
  meetingId,
  state,
}: {
  meetingId: string;
  state: Pick<CallState, 'roomExpiresAt' | 'maxRoomDurationSeconds'>;
}) {
  const plan = useMeetingWorkspaceTier(meetingId).data;
  const deadline = Date.parse(state.roomExpiresAt ?? '');
  const clock = useRoomClock(deadline);
  if (!Number.isFinite(deadline) && !plan) return null;
  return (
    <RoomTimeDetails
      deadline={deadline}
      displayState={resolveRoomCountdownState(
        Number.isFinite(deadline) ? deadline : null,
        clock.started,
        clock.now
      )}
      maxRoomDurationSeconds={state.maxRoomDurationSeconds}
      plan={plan}
    />
  );
}
