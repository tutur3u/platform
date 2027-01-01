import {
  type HabitClock,
  type HabitDetailResponse,
  type HabitTracker,
  habitToday,
  isCurrentPeriod,
} from '../logic/habits';
import type { HabitsState } from './habits-controller';

/** Yesterday's totals are not today's, even while the phone is offline. */
export function turnedDay(
  { today, habits, open }: HabitsState,
  clock: HabitClock
): Partial<HabitsState> | null {
  const now = habitToday(clock);
  if (now === today) return null;
  if (now < today) {
    // Back in an earlier time zone, nothing here says what that day had.
    return {
      today: now,
      load: 'loading',
      habits: null,
      open: open && { ...open, load: 'loading', detail: null, total: 0 },
    };
  }
  const ended = ({ targetPeriod }: HabitTracker) =>
    !isCurrentPeriod(targetPeriod, today, clock);
  return {
    today: now,
    habits:
      habits?.map((row) =>
        ended(row.card.tracker) ? { ...row, total: 0 } : row
      ) ?? null,
    open:
      open?.detail && ended(open.detail.tracker) ? { ...open, total: 0 } : open,
  };
}

/** What the list says about a habit, for logging without a connection. */
export function knownHabit(
  { open, habits }: HabitsState,
  habitId: string
): HabitDetailResponse | null {
  const row = habits?.find(({ card }) => card.tracker.id === habitId);
  const detail =
    open?.id === habitId && open.detail
      ? open.detail
      : row && {
          ...row.card,
          entries: [],
          memberSummaries: [],
          currentPeriodMetrics: [],
        };
  if (!detail) return null;
  const total = open?.detail === detail ? open.total : (row?.total ?? 0);
  const { currentMember } = detail;
  // The day may have changed since the server counted.
  return {
    ...detail,
    currentMember: currentMember && {
      ...currentMember,
      currentPeriodTotal: total,
    },
  };
}

/** The list with a habit that was created or changed. */
export function rowsWith(
  habits: HabitsState['habits'],
  tracker: HabitTracker
): HabitsState['habits'] {
  const known = habits?.some(({ card }) => card.tracker.id === tracker.id);
  if (!known) {
    const card = { tracker, currentMember: null, team: null, leaderboard: [] };
    return habits && [...habits, { card, total: 0 }];
  }
  return (
    habits?.map((row) =>
      row.card.tracker.id === tracker.id
        ? { ...row, card: { ...row.card, tracker } }
        : row
    ) ?? null
  );
}
