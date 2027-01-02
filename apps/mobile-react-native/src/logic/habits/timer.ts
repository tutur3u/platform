import {
  addCalendarDays,
  formatDateKey,
  getZonedParts,
  zonedMidnightUtcMs,
} from '../shared/zonedTime';
import { habitQuickAmounts, primaryFieldForTracker } from './evaluation';
import type { HabitTracker } from './types';

const MINUTE = 60_000;
const MINUTES: ReadonlySet<string> = new Set([
  'min',
  'mins',
  'minute',
  'minutes',
  'phút',
]);

export const isMinutes = (unit: string | null | undefined): boolean =>
  MINUTES.has((unit ?? '').normalize('NFC').trim().toLowerCase());

/** True for a habit whose time can be measured while it is being done. */
export function canTimeHabit(tracker: HabitTracker): boolean {
  const field = primaryFieldForTracker(tracker);
  const unit = field?.unit || tracker.composerConfig.unit;
  return (
    field?.type === 'duration' &&
    (!unit || isMinutes(unit)) &&
    habitQuickAmounts(tracker).length > 0 &&
    // Nobody stops a timer at the moment they wake up.
    tracker.icon !== 'Moon'
  );
}

/** Whole minutes since `start`, and never less than none. */
export const minutesSince = (start: Date, now: Date): number =>
  Math.max(0, Math.floor((now.getTime() - start.getTime()) / MINUTE));

/**
 * The whole minutes of a timer, each under the person's day it was measured
 * on. The seconds left over count nowhere.
 */
export function timedDays(
  start: Date,
  now: Date,
  timeZone: string
): { readonly day: string; readonly minutes: number }[] {
  const end = start.getTime() + minutesSince(start, now) * MINUTE;
  const days: { day: string; minutes: number }[] = [];
  let carried = 0;
  for (let from = start.getTime(); from < end;) {
    const date = getZonedParts(new Date(from), timeZone);
    const { year, month, day } = addCalendarDays(date, 1);
    const to = Math.min(end, zonedMidnightUtcMs(year, month, day, timeZone));
    // A minute that crosses midnight belongs to the day it ends on.
    const exact = (to - from) / MINUTE + carried;
    const minutes = to === end ? Math.round(exact) : Math.floor(exact);
    carried = exact - minutes;
    if (minutes > 0) days.push({ day: formatDateKey(date), minutes });
    from = to;
  }
  return days;
}
