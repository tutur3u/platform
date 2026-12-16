'use client';

import { Clock3 } from '@tuturuuu/icons';
import type { MeetingWorkspaceTier } from '@tuturuuu/internal-api';
import { formatClassTimer } from '@tuturuuu/realtime/meet';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  countdownState,
  nextRoomCountdownAnnouncement,
  type RoomCountdownAnnouncement,
  type RoomCountdownDisplayState,
  resolveRoomCountdownState,
} from '../lib/room-countdown-policy';
import { RoomTimeDetails, useRoomClock } from './room-time-details';

export { countdownState };

/**
 * In-meeting room duration control and plan disclosure.
 *
 * - Unlimited rooms (no server `expiresAt`) never show a countdown timer.
 * - While 60 minutes or more remain, nothing renders in the call bar; the
 *   plan and time details live in the Meeting info dialog instead.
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
  const deadline = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  const hasDeadline = Number.isFinite(deadline);

  const clock = useRoomClock(deadline);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const previousStateRef = useRef<RoomCountdownDisplayState | null>(null);
  const announcedRef = useRef<Set<RoomCountdownAnnouncement>>(new Set());

  // A new deadline restarts the milestone announcements.
  useEffect(() => {
    previousStateRef.current = null;
    announcedRef.current.clear();
    setLiveAnnouncement('');
  }, [deadline]);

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

  const details = (
    <RoomTimeDetails
      deadline={deadline}
      displayState={displayState}
      maxRoomDurationSeconds={maxRoomDurationSeconds}
      plan={plan}
    />
  );

  const live = (
    <span
      aria-atomic="true"
      aria-live="polite"
      className="sr-only"
      data-slot="room-countdown-live"
    >
      {liveAnnouncement}
    </span>
  );

  // An hour or more left: the time lives in Meeting info, not the bar.
  if (displayState.kind !== 'visible') return live;
  const { urgency, fraction } = displayState;
  const isWarning = urgency === 'warning';
  const isCritical = urgency === 'critical';
  const compactTime = formatClassTimer(displayState.remainingMs);

  return (
    <>
      <Popover>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button
                aria-label={t('room_time_action')}
                className={cn(
                  'inline-flex h-full shrink-0 items-center justify-center rounded-full font-medium tabular-nums transition-colors duration-150 active:bg-accent/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
                  compact
                    ? 'gap-1.5 px-2.5 text-xs sm:text-sm'
                    : 'gap-2 px-3 text-sm',
                  isCritical
                    ? 'bg-destructive/10 text-destructive ring-1 ring-destructive/25 ring-inset hover:bg-destructive/15 data-[state=open]:bg-destructive/15'
                    : isWarning
                      ? 'bg-warning/10 text-warning ring-1 ring-inset ring-warning/25 hover:bg-warning/15 data-[state=open]:bg-warning/15'
                      : 'text-foreground hover:bg-accent data-[state=open]:bg-accent'
                )}
                data-slot="room-countdown"
                data-timer-state={displayState.kind}
                data-timer-visible="true"
                data-urgency={urgency}
                type="button"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'relative grid shrink-0 place-items-center',
                    compact ? 'size-5 pointer-coarse:size-6' : 'size-6'
                  )}
                >
                  {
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
                  }
                  <Clock3
                    aria-hidden="true"
                    className={cn(
                      compact ? 'size-2.5 pointer-coarse:size-3' : 'size-3'
                    )}
                  />
                </span>
                {
                  <span
                    aria-hidden="true"
                    className="tracking-tight tabular-nums transition-opacity duration-200 ease-out starting:opacity-0 motion-reduce:transition-none"
                    data-slot="room-countdown-readout"
                  >
                    {compactTime}
                  </span>
                }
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
      {live}
    </>
  );
}
