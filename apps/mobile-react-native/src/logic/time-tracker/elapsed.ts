// Matches apps/mobile/lib/data/models/time_tracking/session.dart, break_record.dart, and features/time_tracker/cubit/time_tracker_cubit.dart

import { parseTimestamp } from '../shared/zonedTime';
import type { TimeTrackingBreak, TimeTrackingSession } from './types';

/** Half-open UTC epoch millisecond interval `[startMs, endMs)`. */
export interface UtcInterval {
  readonly startMs: number;
  readonly endMs: number;
}

export function isSessionRunning(session: TimeTrackingSession): boolean {
  if (session.isRunningFlag !== null) {
    return session.isRunningFlag;
  }
  return session.startTime !== null && session.endTime === null;
}

export function isBreakActive(brk: TimeTrackingBreak): boolean {
  return brk.breakStart !== null && brk.breakEnd === null;
}

/** Merges overlapping or adjacent half-open intervals, discarding invalid ones. */
export function mergeIntervals(
  intervals: readonly UtcInterval[]
): UtcInterval[] {
  const valid = intervals
    .filter(
      (i) =>
        Number.isFinite(i.startMs) &&
        Number.isFinite(i.endMs) &&
        i.endMs > i.startMs
    )
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  const merged: UtcInterval[] = [];
  for (const current of valid) {
    const last = merged[merged.length - 1];
    if (last === undefined || current.startMs > last.endMs) {
      merged.push(current);
    } else if (current.endMs > last.endMs) {
      merged[merged.length - 1] = {
        startMs: last.startMs,
        endMs: current.endMs,
      };
    }
  }
  return merged;
}

/** Subtracts merged pause intervals from a single base interval `[baseStart, baseEnd)`. */
export function subtractPauseIntervals(
  base: UtcInterval,
  pauses: readonly UtcInterval[]
): UtcInterval[] {
  if (base.endMs <= base.startMs) return [];
  const mergedPauses = mergeIntervals(
    pauses.map((p) => ({
      startMs: Math.max(base.startMs, p.startMs),
      endMs: Math.min(base.endMs, p.endMs),
    }))
  );

  const active: UtcInterval[] = [];
  let cursor = base.startMs;
  for (const pause of mergedPauses) {
    if (pause.startMs > cursor) {
      active.push({ startMs: cursor, endMs: pause.startMs });
    }
    if (pause.endMs > cursor) {
      cursor = pause.endMs;
    }
  }
  if (cursor < base.endMs) {
    active.push({ startMs: cursor, endMs: base.endMs });
  }
  return active;
}

/** Computes a break's duration in milliseconds at `now`. */
export function computeBreakDurationMs(
  brk: TimeTrackingBreak,
  now: Date
): number {
  if (brk.breakDurationSeconds !== null) {
    return Math.max(0, brk.breakDurationSeconds * 1000);
  }
  const start = parseTimestamp(brk.breakStart);
  if (start === null) return 0;
  const end = parseTimestamp(brk.breakEnd) ?? now;
  const diff = end.getTime() - start.getTime();
  return diff > 0 ? diff : 0;
}

function breakToInterval(
  brk: TimeTrackingBreak,
  nowMs: number
): UtcInterval | null {
  const start = parseTimestamp(brk.breakStart);
  if (start === null) return null;
  const startMs = start.getTime();
  const parsedEnd = parseTimestamp(brk.breakEnd);
  let endMs: number;
  if (parsedEnd !== null) {
    endMs = parsedEnd.getTime();
  } else if (brk.breakDurationSeconds !== null) {
    endMs = startMs + Math.max(0, brk.breakDurationSeconds * 1000);
  } else {
    endMs = nowMs;
  }
  return endMs > startMs ? { startMs, endMs } : null;
}

/**
 * Resolves the active (non-paused) UTC intervals of a session at `now`.
 * Active breaks freeze elapsed time at `breakStart`; completed breaks are
 * subtracted without double-counting overlaps.
 */
export function resolveSessionActiveIntervals(
  session: TimeTrackingSession,
  now: Date,
  breaks: readonly TimeTrackingBreak[] = []
): UtcInterval[] {
  const start = parseTimestamp(session.startTime);
  if (start === null) return [];
  const startMs = start.getTime();
  const nowMs = now.getTime();

  const parsedEnd = parseTimestamp(session.endTime);
  if (
    parsedEnd === null &&
    !isSessionRunning(session) &&
    session.durationSeconds !== null
  ) {
    // Server-supplied durationSeconds on a stopped session is already net of breaks.
    const netMs = Math.max(0, session.durationSeconds * 1000);
    return netMs > 0 ? [{ startMs, endMs: startMs + netMs }] : [];
  }

  const endMs = parsedEnd !== null ? parsedEnd.getTime() : nowMs;
  if (endMs <= startMs) return [];

  const pauseIntervals: UtcInterval[] = [];
  for (const brk of breaks) {
    const interval = breakToInterval(brk, nowMs);
    if (interval !== null) {
      pauseIntervals.push(interval);
    }
  }

  return subtractPauseIntervals({ startMs, endMs }, pauseIntervals);
}

/**
 * Computes net elapsed time in milliseconds for a session at `now`,
 * subtracting any provided pause/break intervals.
 */
export function computeSessionElapsedMs(
  session: TimeTrackingSession,
  now: Date,
  breaks: readonly TimeTrackingBreak[] = []
): number {
  if (
    breaks.length === 0 &&
    session.durationSeconds !== null &&
    !isSessionRunning(session)
  ) {
    return Math.max(0, session.durationSeconds * 1000);
  }
  const intervals = resolveSessionActiveIntervals(session, now, breaks);
  let total = 0;
  for (const seg of intervals) {
    total += seg.endMs - seg.startMs;
  }
  return total;
}

export interface RunningSessionSnapshot {
  readonly isRunning: boolean;
  readonly isPaused: boolean;
  readonly elapsedMs: number;
  readonly activeBreakElapsedMs: number;
}

/** Computes live running/paused status and elapsed durations for the active session. */
export function computeRunningSessionSnapshot(
  session: TimeTrackingSession | null,
  activeBreak: TimeTrackingBreak | null,
  now: Date,
  allBreaks: readonly TimeTrackingBreak[] = []
): RunningSessionSnapshot {
  if (session === null) {
    return {
      isRunning: false,
      isPaused: false,
      elapsedMs: 0,
      activeBreakElapsedMs: 0,
    };
  }

  const breakIsActive = activeBreak !== null && isBreakActive(activeBreak);
  const breaksForCalc =
    activeBreak !== null && !allBreaks.some((b) => b.id === activeBreak.id)
      ? [...allBreaks, activeBreak]
      : allBreaks;

  const sessionRunning = isSessionRunning(session);
  const isPaused = breakIsActive || (!sessionRunning && activeBreak !== null);
  const elapsedMs = computeSessionElapsedMs(session, now, breaksForCalc);
  const activeBreakElapsedMs =
    activeBreak !== null ? computeBreakDurationMs(activeBreak, now) : 0;

  return {
    isRunning: sessionRunning && !isPaused,
    isPaused,
    elapsedMs,
    activeBreakElapsedMs,
  };
}
