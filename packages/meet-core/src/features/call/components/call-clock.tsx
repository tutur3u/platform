'use client';

import type { MeetingWorkspaceTier } from '@tuturuuu/internal-api';
import { cn } from '@tuturuuu/utils/format';
import { useMeetingWorkspaceTier } from '../../meeting-ai/use-meeting-workspace-tier';
import type { CallState } from '../lib/call-state';
import { isExternalRoomAdmin } from '../lib/participant-identity';
import { AttendancePanel } from './attendance-panel';
import { ClassTimerChip, useClassTimerAnnouncement } from './class-timer';
import { useClassTimerRemaining } from './class-timer-clock';
import { RoomCountdown } from './room-countdown';

/**
 * The call's clocks: the room's time-limit & plan control and the room timer
 * while one is set (read-only here; hosts change it from Activities). The plan
 * tier lives exclusively inside the room-time tooltip/popover rather than as a
 * separate badge in meeting chrome. From `lg` up they sit inside a unified
 * Sorbet capsule at the leading edge of the control bar; phones keep a compact
 * copy in the header. Each placement hides the other with `display`, so only
 * one polite status is ever exposed.
 */
export function CallTimers({
  meetingId,
  plan: explicitPlan,
  state,
  className,
  align = 'end',
  compact = false,
}: {
  /** Resolves the meeting workspace tier for the timer tooltip/popover. */
  meetingId?: string;
  /** Optional pre-resolved plan (used by tests and static fixtures). */
  plan?: MeetingWorkspaceTier | null;
  state: CallState;
  className?: string;
  /** Popover alignment: `start` at the bar's left edge, `end` in the header. */
  align?: 'start' | 'end';
  /** Compact sizing for tight placements such as the mobile call header. */
  compact?: boolean;
}) {
  const tierQuery = useMeetingWorkspaceTier(
    explicitPlan === undefined ? (meetingId ?? '') : ''
  );
  const plan = explicitPlan !== undefined ? explicitPlan : tierQuery.data;

  const timer = state.classTimerEnabled ? state.classTimer : null;
  const { ended: timerEnded } = useClassTimerRemaining(
    timer,
    state.classTimerClockSkew
  );
  // Once time is up, the stage banner takes over and the chip steps aside;
  // omit the chip divider so no dangling hairline renders in the capsule.
  const activeTimer = timer && !timerEnded ? timer : null;
  const hasRoomDeadline = Number.isFinite(
    Date.parse(state.roomExpiresAt ?? '')
  );
  const hasRoomControl = hasRoomDeadline || !!plan;
  const announcement = useClassTimerAnnouncement(
    timer,
    state.classTimerClockSkew
  );

  return (
    <div className={cn('flex min-w-0 shrink-0 items-center', className)}>
      <div
        className={cn(
          'group/timers hidden min-w-0 items-center rounded-full bg-card/95 text-foreground shadow-elevation-1 ring-1 ring-border/80 transition-colors duration-200 has-[[data-slot=room-countdown],[data-slot=class-timer-chip]]:inline-flex motion-reduce:transition-none',
          compact
            ? 'h-8 gap-0.5 p-0.5 pointer-coarse:h-11 pointer-coarse:gap-1 pointer-coarse:p-1'
            : 'h-11 gap-1 p-1'
        )}
        data-slot="call-timers-pill"
      >
        <RoomCountdown
          align={align}
          compact={compact}
          expiresAt={state.roomExpiresAt}
          maxRoomDurationSeconds={state.maxRoomDurationSeconds}
          plan={plan}
        />
        {hasRoomControl && activeTimer && (
          <span
            aria-hidden="true"
            className="h-4 w-px shrink-0 bg-border/70"
            data-slot="timers-divider"
          />
        )}
        {activeTimer && (
          <ClassTimerChip
            className={cn(
              'h-full',
              compact &&
                'px-2 text-xs pointer-coarse:px-2.5 pointer-coarse:text-sm'
            )}
            clockSkew={state.classTimerClockSkew}
            timer={activeTimer}
          />
        )}
      </div>
      <span aria-live="polite" className="sr-only" role="status">
        {announcement}
      </span>
    </div>
  );
}

/** Attendance for hosts and co-hosts, shown in the call header. */
export function CallAttendance({
  meetingId,
  state,
}: {
  meetingId: string;
  state: CallState;
}) {
  const canView =
    (state.classRole === 'host' || state.classRole === 'cohost') &&
    state.classAttendanceEnabled &&
    !isExternalRoomAdmin(state);
  return canView ? <AttendancePanel meetingId={meetingId} /> : null;
}

/**
 * The header's clocks: the timers on phones only (the call bar shows them
 * from `lg` up) and attendance for hosts and co-hosts at every width.
 */
export function CallClock({
  meetingId,
  state,
}: {
  meetingId: string;
  state: CallState;
}) {
  // No wrapper: from `lg` up the timers are hidden, and an empty wrapper
  // would still take a gap in the header's action row.
  return (
    <>
      <CallTimers
        className="lg:hidden"
        compact
        meetingId={meetingId}
        state={state}
      />
      <CallAttendance meetingId={meetingId} state={state} />
    </>
  );
}
