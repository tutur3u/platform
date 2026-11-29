'use client';

import { useEffect, useState } from 'react';
import type { CallState } from '../lib/call-state';

export type ClassTimer = NonNullable<CallState['classTimer']>;

/** The room's clock: this device's clock plus the skew the room measured. */
function useSyncedClock(skew: number, running: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);
  return now + skew;
}

/**
 * Remaining time of the room timer on the room's clock; null without a
 * timer. Every client counts down from the timer's end time on its own, so
 * the room never sends a tick.
 */
export function useClassTimerRemaining(
  timer: ClassTimer | null,
  clockSkew = 0
) {
  const clock = useSyncedClock(clockSkew, timer?.status === 'running');
  const remaining = !timer
    ? null
    : timer.status === 'paused'
      ? timer.remainingMs
      : timer.status === 'ended' || !timer.endsAt
        ? 0
        : Math.max(0, Date.parse(timer.endsAt) - clock);
  return { remaining, ended: timer?.status === 'ended' || remaining === 0 };
}

export type ClassTimerUrgency =
  | 'calm'
  | 'warning'
  | 'critical'
  | 'paused'
  | 'ended';

/** The last ten seconds are critical. */
export const CLASS_TIMER_CRITICAL_MS = 10_000;

/**
 * How pressing the room timer looks: a warning for the last minute (or the
 * last fifth of a shorter timer), critical for the last ten seconds, and its
 * own states once paused or ended.
 */
export function classTimerUrgency({
  status,
  remaining,
  durationMs,
  ended,
}: {
  status: ClassTimer['status'];
  remaining: number;
  durationMs: number;
  ended: boolean;
}): ClassTimerUrgency {
  if (ended) return 'ended';
  if (status === 'paused') return 'paused';
  if (remaining <= CLASS_TIMER_CRITICAL_MS) return 'critical';
  const warning = Math.max(
    CLASS_TIMER_CRITICAL_MS,
    Math.min(60_000, durationMs / 5)
  );
  return remaining <= warning ? 'warning' : 'calm';
}

/** Share of the timer still left, from 0 to 100. */
export function classTimerLeftPercent(remaining: number, durationMs: number) {
  if (durationMs <= 0) return 0;
  return Math.min(100, Math.max(0, (remaining / durationMs) * 100));
}
