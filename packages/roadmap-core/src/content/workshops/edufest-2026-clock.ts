/**
 * EduFest 2026 session clock: where the run of show is at a given moment.
 * Pure, so the server and the first client render agree; the page ticks it
 * after hydration. Times are minutes from T0 (10:00 ICT on the workshop day).
 */
import { WORKSHOP_EVENT } from './edufest-2026.ts';
import {
  RUN_OF_SHOW,
  type RunStep,
  SESSION_MINUTES,
} from './edufest-2026-run.ts';

/** Overrun or extra questions run to this minute; it is the hard stop. */
export const HARD_STOP_MINUTES = 60;

const MINUTE_MS = 60_000;

/** T0 as epoch ms, or null while the date is unknown. */
export function sessionStart(isoDate: string | null = WORKSHOP_EVENT.isoDate) {
  return isoDate ? Date.parse(`${isoDate}T10:00:00+07:00`) : null;
}

export type SessionClock =
  | { phase: 'unscheduled' }
  /** Before doors open; `msToDoors` counts down to S0. */
  | { phase: 'before'; msToDoors: number }
  /** Inside a step, doors included. */
  | {
      phase: 'live';
      step: RunStep;
      /** Minutes from T0, negative while doors are open. */
      minute: number;
      /** Whole minutes left in the step, at least 1 while it runs. */
      stepMinutesLeft: number;
      /** Share of the 45-minute session done, 0 to 1. */
      progress: number;
    }
  /** After 10:45 and before the hard stop: overrun or extra Q&A. */
  | { phase: 'buffer'; minutesToHardStop: number }
  | { phase: 'ended' };

export function sessionClock(
  now: number,
  start: number | null = sessionStart()
): SessionClock {
  if (start === null) return { phase: 'unscheduled' };
  const first = RUN_OF_SHOW[0];
  const minute = (now - start) / MINUTE_MS;
  if (!first || minute < first.start)
    return {
      phase: 'before',
      msToDoors: start + (first?.start ?? 0) * MINUTE_MS - now,
    };
  const step = RUN_OF_SHOW.find((s) => minute >= s.start && minute < s.end);
  if (step)
    return {
      phase: 'live',
      step,
      minute,
      stepMinutesLeft: Math.max(1, Math.ceil(step.end - minute)),
      progress: Math.min(1, Math.max(0, minute / SESSION_MINUTES)),
    };
  if (minute < HARD_STOP_MINUTES)
    return {
      phase: 'buffer',
      minutesToHardStop: Math.max(1, Math.ceil(HARD_STOP_MINUTES - minute)),
    };
  return { phase: 'ended' };
}

/** "3d 04:05" (days, hours, minutes) or "04:05:09" under a day. */
export function countdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return days > 0
    ? `${days}d ${pad(hours)}:${pad(minutes)}`
    : `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/** Each step's share of the 45-minute session, for the timeline bar. */
export function timelineSegments(steps: readonly RunStep[] = RUN_OF_SHOW) {
  return steps
    .filter((step) => step.end > 0)
    .map((step) => ({
      id: step.id,
      seat: step.seat,
      from: Math.max(0, step.start),
      minutes: step.end - Math.max(0, step.start),
    }));
}
