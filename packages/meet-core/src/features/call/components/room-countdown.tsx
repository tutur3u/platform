'use client';

import { Clock3 } from '@tuturuuu/icons';
import type { MeetingWorkspaceTier } from '@tuturuuu/internal-api';
import { formatClassTimer } from '@tuturuuu/realtime/meet';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  countdownState,
  formatMeetingLimitDuration,
  nextRoomCountdownAnnouncement,
  type RoomCountdownAnnouncement,
  type RoomCountdownDisplayState,
  resolveRoomCountdownState,
  shouldShowMeetingUpgradeHint,
} from '../lib/room-countdown-policy';
import { useMeetingTimeZone } from './meeting-local-time';
import {
  MeetingPlanPopoverDetails,
  MeetingUpgradeHintBanner,
} from './meeting-tier-badge';

export { countdownState };

/**
 * In-meeting room duration control and plan disclosure.
 *
 * - Unlimited rooms (no server `expiresAt`) never show a countdown timer.
 * - While 60 minutes or more remain, the countdown readout is hidden and a
 *   quiet clock affordance stays in the same slot so the plan/tier and time
 *   details remain reachable on hover, focus, or tap.
 * - Below 60 minutes, the compact Sorbet timer pill appears smoothly through
 *   normal, warning (<= 5 min), and critical (<= 1 min) states down to 00:00,
 *   announcing reveal, 5-minute, and 1-minute milestones politely.
 */
export function RoomCountdown({
  expiresAt,
  maxRoomDurationSeconds,
  plan,
  align = 'end',
  compact = false,
}: {
  expiresAt?: string;
  /** Server-signed room duration ceiling in seconds. */
  maxRoomDurationSeconds?: number;
  /** Server-resolved workspace plan details shown inside tooltip/popover only. */
  plan?: MeetingWorkspaceTier | null;
  align?: 'start' | 'end';
  compact?: boolean;
}) {
  const t = useTranslations('meet.call');
  const format = useFormatter();
  const timeZone = useMeetingTimeZone();
  const deadline = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  const hasDeadline = Number.isFinite(deadline);

  const [clock, setClock] = useState<{ started: number; now: number }>(() => {
    const now = Date.now();
    return { started: now, now };
  });
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const previousStateRef = useRef<RoomCountdownDisplayState | null>(null);
  const announcedRef = useRef<Set<RoomCountdownAnnouncement>>(new Set());

  useEffect(() => {
    previousStateRef.current = null;
    announcedRef.current.clear();
    setLiveAnnouncement('');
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

  const displayState = resolveRoomCountdownState(
    hasDeadline ? deadline : null,
    clock.started,
    clock.now
  );

  useEffect(() => {
    const milestone = nextRoomCountdownAnnouncement(
      previousStateRef.current,
      displayState,
      announcedRef.current
    );
    previousStateRef.current = displayState;
    if (!milestone) return;
    announcedRef.current.add(milestone);
    const message =
      milestone === 'critical'
        ? t('room_time_announce_critical')
        : milestone === 'warning'
          ? t('room_time_announce_warning')
          : t('room_time_announce_revealed');
    setLiveAnnouncement(message);
  }, [displayState, t]);

  if (!hasDeadline && !plan) return null;

  const isVisible = displayState.kind === 'visible';
  const urgency = isVisible ? displayState.urgency : 'normal';
  const isWarning = isVisible && urgency === 'warning';
  const isCritical = isVisible && urgency === 'critical';

  const remainingMs =
    displayState.kind === 'unlimited' ? null : displayState.remainingMs;
  const remainingSeconds =
    displayState.kind === 'unlimited' ? null : displayState.remainingSeconds;
  const fraction = displayState.kind === 'visible' ? displayState.fraction : 1;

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

  const compactTime =
    remainingMs === null ? null : formatClassTimer(remainingMs);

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

  const showUpgradeHint = shouldShowMeetingUpgradeHint(plan?.tier);

  const details = (
    <div className="space-y-2.5 text-sm" data-slot="room-countdown-details">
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
              isCritical
                ? 'text-destructive'
                : isWarning
                  ? 'text-warning'
                  : 'text-foreground'
            )}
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
      {showUpgradeHint && <MeetingUpgradeHintBanner />}
    </div>
  );

  const buttonLabel = isVisible
    ? t('room_time_action')
    : t('room_time_info_action');

  return (
    <>
      <Popover>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button
                aria-label={buttonLabel}
                className={cn(
                  'inline-flex h-full shrink-0 items-center justify-center rounded-full font-medium tabular-nums transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                  isVisible
                    ? compact
                      ? 'gap-1.5 px-2 text-xs pointer-coarse:gap-2 pointer-coarse:px-2.5 pointer-coarse:text-sm'
                      : 'gap-2 px-2.5 text-sm'
                    : compact
                      ? 'size-7 pointer-coarse:size-9'
                      : 'size-9',
                  isCritical
                    ? 'bg-destructive/10 text-destructive ring-1 ring-destructive/25 ring-inset hover:bg-destructive/15 data-[state=open]:bg-destructive/15'
                    : isWarning
                      ? 'bg-warning/10 text-warning ring-1 ring-inset ring-warning/25 hover:bg-warning/15 data-[state=open]:bg-warning/15'
                      : isVisible
                        ? 'text-foreground hover:bg-accent data-[state=open]:bg-accent'
                        : 'text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground'
                )}
                data-slot="room-countdown"
                data-timer-state={displayState.kind}
                data-timer-visible={isVisible ? 'true' : 'false'}
                data-urgency={urgency}
                type="button"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'relative grid shrink-0 place-items-center',
                    isVisible
                      ? compact
                        ? 'size-5 pointer-coarse:size-6'
                        : 'size-6'
                      : 'size-4'
                  )}
                >
                  {isVisible && (
                    <svg
                      aria-hidden="true"
                      className="absolute inset-0 size-full -rotate-90 transition-opacity duration-200 ease-out starting:opacity-0 motion-reduce:transition-none"
                      viewBox="0 0 24 24"
                    >
                      <circle
                        className="opacity-20"
                        cx="12"
                        cy="12"
                        fill="none"
                        r="10"
                        stroke="currentColor"
                        strokeWidth="2"
                      />
                      <circle
                        cx="12"
                        cy="12"
                        fill="none"
                        pathLength="100"
                        r="10"
                        stroke="currentColor"
                        strokeDasharray="100"
                        strokeDashoffset={100 * (1 - fraction)}
                        strokeLinecap="round"
                        strokeWidth="2"
                      />
                    </svg>
                  )}
                  <Clock3
                    aria-hidden="true"
                    className={cn(
                      isVisible
                        ? compact
                          ? 'size-2.5 pointer-coarse:size-3'
                          : 'size-3'
                        : 'size-4'
                    )}
                  />
                </span>
                {isVisible && compactTime !== null && (
                  <span
                    aria-hidden="true"
                    className="tracking-tight tabular-nums transition-opacity duration-200 ease-out starting:opacity-0 motion-reduce:transition-none"
                    data-slot="room-countdown-readout"
                  >
                    {compactTime}
                  </span>
                )}
              </button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent className="w-72 max-w-xs p-3" side="top">
            {details}
          </TooltipContent>
        </Tooltip>
        <PopoverContent align={align} className="w-72 max-w-xs p-3">
          {details}
        </PopoverContent>
      </Popover>
      <span
        aria-atomic="true"
        aria-live="polite"
        className="sr-only"
        data-slot="room-countdown-live"
      >
        {liveAnnouncement}
      </span>
    </>
  );
}
