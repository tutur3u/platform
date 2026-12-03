'use client';

import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import type { CallState } from '../lib/call-state';
import { isExternalRoomAdmin } from '../lib/participant-identity';
import { AttendancePanel } from './attendance-panel';
import { ClassTimerChip, useClassTimerAnnouncement } from './class-timer';
import { useClassTimerRemaining } from './class-timer-clock';
import { RoomCountdown } from './room-countdown';

/**
 * The call's clocks: the room's time limit, the room timer while one is set
 * (read-only here; hosts change it from Activities), and optional trailing
 * context such as the workspace tier. From `lg` up they sit inside a unified
 * capsule at the leading edge of the control bar; phones keep a compact copy
 * in the header, where the bar has no room. Each placement hides the other
 * with `display`, so only one polite status is ever exposed.
 */
export function CallTimers({
  state,
  className,
  align = 'end',
  badge,
  compact = false,
}: {
  state: CallState;
  className?: string;
  /** Trailing item such as the workspace tier, shown only where given. */
  badge?: ReactNode;
  /** Popover alignment: `start` at the bar's left edge, `end` in the header. */
  align?: 'start' | 'end';
  /** Compact sizing for tight placements such as the mobile call header. */
  compact?: boolean;
}) {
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
  const hasAnyTimer = hasRoomDeadline || !!activeTimer;
  const announcement = useClassTimerAnnouncement(
    timer,
    state.classTimerClockSkew
  );
  return (
    <div className={cn('flex min-w-0 shrink-0 items-center', className)}>
      <div
        className={cn(
          'group/timers hidden min-w-0 items-center rounded-full border border-border bg-background text-foreground has-[>:not(:empty)]:inline-flex',
          compact
            ? 'h-8 gap-0.5 p-0.5 pointer-coarse:h-11 pointer-coarse:gap-1 pointer-coarse:p-1'
            : 'h-11 gap-1 p-1'
        )}
        data-slot="call-timers-pill"
      >
        <RoomCountdown
          expiresAt={state.roomExpiresAt}
          align={align}
          compact={compact}
        />
        {hasRoomDeadline && activeTimer && (
          <span
            aria-hidden="true"
            className="h-4 w-px shrink-0 bg-border/70"
            data-slot="timers-divider"
          />
        )}
        {activeTimer && (
          <ClassTimerChip
            timer={activeTimer}
            clockSkew={state.classTimerClockSkew}
            className={cn(
              'h-full',
              compact &&
                'px-2 text-xs pointer-coarse:px-2.5 pointer-coarse:text-sm'
            )}
          />
        )}
        {hasAnyTimer && badge && (
          <span
            aria-hidden="true"
            className="hidden h-4 w-px shrink-0 bg-border/70 group-has-[[data-slot=meeting-tier-badge]]/timers:block"
            data-slot="timers-tier-divider"
          />
        )}
        {badge}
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
      <CallTimers state={state} className="lg:hidden" compact />
      <CallAttendance meetingId={meetingId} state={state} />
    </>
  );
}
