/** Remaining time below this threshold reveals the in-meeting countdown timer. */
export const ROOM_COUNTDOWN_REVEAL_THRESHOLD_SECONDS = 3600;
export const ROOM_COUNTDOWN_REVEAL_THRESHOLD_MS =
  ROOM_COUNTDOWN_REVEAL_THRESHOLD_SECONDS * 1000;

/** Warning tone threshold (5 minutes remaining). */
export const ROOM_COUNTDOWN_WARNING_THRESHOLD_SECONDS = 300;
export const ROOM_COUNTDOWN_WARNING_THRESHOLD_MS =
  ROOM_COUNTDOWN_WARNING_THRESHOLD_SECONDS * 1000;

/** Critical tone threshold (1 minute remaining). */
export const ROOM_COUNTDOWN_CRITICAL_THRESHOLD_SECONDS = 60;
export const ROOM_COUNTDOWN_CRITICAL_THRESHOLD_MS =
  ROOM_COUNTDOWN_CRITICAL_THRESHOLD_SECONDS * 1000;

export type RoomCountdownUrgency = 'normal' | 'warning' | 'critical';

export type RoomCountdownAnnouncement = 'revealed' | 'warning' | 'critical';

/**
 * Mutually exclusive presentation states for the room time-limit control:
 * - `unlimited`: room has no server deadline; the timer is never shown.
 * - `hidden`: remaining time is >= 1 hour; the timer is hidden behind a quiet
 *   info/clock affordance that still opens the plan & time popover.
 * - `visible`: remaining time is < 1 hour; the compact countdown pill is shown
 *   with normal, warning (<= 5m), or critical (<= 1m) urgency styling.
 */
export type RoomCountdownDisplayState =
  | { kind: 'unlimited' }
  | {
      kind: 'hidden';
      remainingMs: number;
      remainingSeconds: number;
      fraction: number;
    }
  | {
      kind: 'visible';
      remainingMs: number;
      remainingSeconds: number;
      fraction: number;
      urgency: RoomCountdownUrgency;
    };

/** The ring counts down the time available when this device joins the room. */
export function countdownState(deadline: number, started: number, now: number) {
  const remaining = Math.max(0, deadline - now);
  const total = Math.max(1, deadline - started);
  return { remaining, fraction: Math.min(1, remaining / total) };
}

/** Resolves the room countdown display state from the server deadline. */
export function resolveRoomCountdownState(
  deadline: number | null | undefined,
  started: number,
  now: number
): RoomCountdownDisplayState {
  if (deadline == null || !Number.isFinite(deadline)) {
    return { kind: 'unlimited' };
  }
  const remainingMs = Math.max(0, deadline - now);
  // Matches `formatClassTimer` ceiling-to-second rounding so `60:00` stays
  // hidden and `59:59` is the exact first visible tick.
  const remainingSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  if (remainingSeconds >= ROOM_COUNTDOWN_REVEAL_THRESHOLD_SECONDS) {
    const total = Math.max(1, deadline - started);
    return {
      kind: 'hidden',
      remainingMs,
      remainingSeconds,
      fraction: Math.min(1, remainingMs / total),
    };
  }
  // Once inside the final hour, progress fills against the shorter of the
  // 1-hour reveal window or the joined room window so the ring reads clearly.
  const visibleWindowMs = Math.min(
    ROOM_COUNTDOWN_REVEAL_THRESHOLD_MS,
    Math.max(1, deadline - started)
  );
  const fraction = Math.min(1, remainingMs / visibleWindowMs);
  const urgency: RoomCountdownUrgency =
    remainingSeconds <= ROOM_COUNTDOWN_CRITICAL_THRESHOLD_SECONDS
      ? 'critical'
      : remainingSeconds <= ROOM_COUNTDOWN_WARNING_THRESHOLD_SECONDS
        ? 'warning'
        : 'normal';
  return {
    kind: 'visible',
    remainingMs,
    remainingSeconds,
    fraction,
    urgency,
  };
}

/**
 * Determines whether transitioning from `previous` to `next` crosses an
 * announcement milestone (timer reveal at < 1h, 5-minute warning, or 1-minute
 * critical warning), without repeating already-announced milestones.
 */
export function nextRoomCountdownAnnouncement(
  previous: RoomCountdownDisplayState | null,
  next: RoomCountdownDisplayState,
  announced: ReadonlySet<RoomCountdownAnnouncement>
): RoomCountdownAnnouncement | null {
  if (next.kind !== 'visible') return null;

  if (
    next.urgency === 'critical' &&
    !(previous?.kind === 'visible' && previous.urgency === 'critical') &&
    !announced.has('critical')
  ) {
    return 'critical';
  }

  if (
    next.urgency === 'warning' &&
    !(
      previous?.kind === 'visible' &&
      (previous.urgency === 'warning' || previous.urgency === 'critical')
    ) &&
    !announced.has('warning')
  ) {
    return 'warning';
  }

  if (previous?.kind === 'hidden' && !announced.has('revealed')) {
    return 'revealed';
  }

  return null;
}

/** Breaks a server-provided room duration limit in seconds into a display unit. */
export function formatMeetingLimitDuration(
  seconds?: number | null
): { unit: 'days' | 'hours' | 'minutes'; value: number } | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds >= 86_400 && seconds % 86_400 === 0) {
    return { unit: 'days', value: Math.round(seconds / 86_400) };
  }
  if (seconds >= 3600 && seconds % 3600 === 0) {
    return { unit: 'hours', value: Math.round(seconds / 3600) };
  }
  return { unit: 'minutes', value: Math.max(1, Math.round(seconds / 60)) };
}

/** Upgrade hint is shown only for the Free tier inside the info popover. */
export function shouldShowMeetingUpgradeHint(tier?: string | null): boolean {
  return tier?.toUpperCase() === 'FREE';
}
