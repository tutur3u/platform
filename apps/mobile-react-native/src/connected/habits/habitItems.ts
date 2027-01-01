import type { HabitItem } from '../../features/habits/HabitsScreen';
import {
  formatHabitFieldValue,
  resolvePrimaryFieldUnit,
} from '../../features/habits/habitTemplates';
import type {
  HabitEntryItem,
  HabitTrackerDetail,
} from '../../features/habits/types';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { WaitingEntry } from '../../data/kept-entries';
import {
  canQuickLogHabit,
  habitQuickAmounts,
  type HabitClock,
  type HabitDetailResponse,
  type HabitEntry,
  type HabitFieldSchema,
  habitTotalWaiting,
  isHabitTargetMet,
  isServerPeriod,
  type HabitTracker,
  primaryFieldForTracker,
} from '../../logic/habits';
import { asPersonName } from '../../logic/shared/personName';
import {
  getZonedParts,
  parseDateKey,
  parseTimestamp,
} from '../../logic/shared/zonedTime';
import type { HabitRow } from '../../state/habits-controller';

export const numberText = (value: number, locale: Locale) =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);

const unitOf = (tracker: HabitTracker) =>
  resolvePrimaryFieldUnit(
    tracker.inputSchema,
    tracker.primaryMetricKey,
    tracker.composerConfig.unit
  );

export function targetText(tracker: HabitTracker, locale: Locale): string {
  const unit = unitOf(tracker);
  const target = numberText(tracker.targetValue, locale);
  return unit ? `${target} ${unit}` : target;
}

export function progressText(
  tracker: HabitTracker,
  total: number,
  locale: Locale
): string {
  const m = getMessages(locale);
  const daily = tracker.targetPeriod === 'daily';
  if (
    daily &&
    tracker.targetValue === 1 &&
    primaryFieldForTracker(tracker)?.type === 'boolean'
  ) {
    return total >= 1 ? m.habitsDoneToday : m.habitsNotDoneToday;
  }
  return formatMessage(daily ? m.habitsProgressToday : m.habitsProgressWeek, {
    total: numberText(total, locale),
    target: targetText(tracker, locale),
  });
}

/** Shows a member's name, and never an email address in its place. */
export function memberName(name: string | undefined, locale: Locale): string {
  return asPersonName(name) ?? getMessages(locale).unnamedPerson;
}

/** The total with what this phone has not sent yet. */
export const shownTotal = (
  tracker: HabitTracker,
  total: number,
  waiting: readonly WaitingEntry[],
  clock: HabitClock
): number =>
  habitTotalWaiting(
    tracker,
    total,
    waiting.flatMap(({ habitId, stopped, content }) =>
      habitId === tracker.id && !stopped ? [content] : []
    ),
    clock
  );

export function toHabitItem(
  { card: { tracker, currentMember }, total: sent }: HabitRow,
  clock: HabitClock,
  locale: Locale,
  waiting: readonly WaitingEntry[] = []
): HabitItem {
  const m = getMessages(locale);
  const total = shownTotal(tracker, sent, waiting, clock);
  const unit = unitOf(tracker);
  const streak = currentMember?.streak.currentStreak ?? 0;
  return {
    id: tracker.id,
    name: tracker.name,
    streak,
    streakLabel: isServerPeriod(tracker.targetPeriod, clock)
      ? formatMessage(
          tracker.targetPeriod === 'daily'
            ? m.habitsStreakDays
            : m.habitsStreakWeeks,
          { count: streak }
        )
      : null,
    target: tracker.targetValue,
    todayTotal: total,
    progressLabel: progressText(tracker, total, locale),
    doneToday: targetMet(tracker, total),
    quickCheck: !targetMet(tracker, total) && canQuickLogHabit(tracker, 'self'),
    quickAdd: habitQuickAmounts(tracker).map((value) => {
      const amount = numberText(value, locale);
      return { value, label: unit ? `+${amount} ${unit}` : `+${amount}` };
    }),
  };
}

export function toHabitDetail(
  detail: HabitDetailResponse,
  total: number,
  userId: string,
  clock: HabitClock,
  locale: Locale
): HabitTrackerDetail {
  const m = getMessages(locale);
  const { tracker, currentMember, entries, leaderboard } = detail;
  const periods = (count: number) =>
    formatMessage(
      tracker.targetPeriod === 'daily' ? m.habitsDays : m.habitsWeeks,
      { count }
    );
  const streak = currentMember?.streak;
  const upToDate = isServerPeriod(tracker.targetPeriod, clock);
  const unit = unitOf(tracker);
  return {
    id: tracker.id,
    name: tracker.name,
    description: tracker.description,
    currentStreakLabel: upToDate ? periods(streak?.currentStreak ?? 0) : null,
    bestStreakLabel: periods(streak?.bestStreak ?? 0),
    consistencyLabel: `${numberText(streak?.consistencyRate ?? 0, locale)}%`,
    todayProgressLabel: progressText(tracker, total, locale),
    targetMet: targetMet(tracker, total),
    entries: entries.map((entry): HabitEntryItem => {
      const mine = entry.userId === userId;
      return {
        id: entry.id,
        dateLabel: entryTime(entry, clock.timeZone, locale),
        valueLabel: entryText(tracker, entry, locale),
        note: entry.note,
        tags: entry.tags,
        memberName: mine ? null : memberName(entry.member?.displayName, locale),
        readOnly: !mine,
      };
    }),
    leaderboard: leaderboard.map((row, index) => {
      const value = numberText(row.currentPeriodTotal, locale);
      return {
        id: row.member.userId || String(index),
        rank: index + 1,
        memberName: memberName(row.member.displayName, locale),
        streakLabel: upToDate ? periods(row.currentStreak) : null,
        valueLabel: !upToDate ? null : unit ? `${value} ${unit}` : value,
      };
    }),
  };
}

export const targetMet = (tracker: HabitTracker, total: number) =>
  isHabitTargetMet(total, tracker.targetValue, tracker.targetOperator);

/** The habit's own value first, then what else was noted with it. */
export function entryText(
  tracker: HabitTracker,
  { values, primaryValue }: Pick<HabitEntry, 'values' | 'primaryValue'>,
  locale: Locale
): string {
  const m = getMessages(locale);
  const text = (field: HabitFieldSchema | null, value: unknown) => {
    if (typeof value === 'number') {
      const unit = field?.unit?.trim();
      const number = numberText(value, locale);
      return unit ? `${number} ${unit}` : number;
    }
    return formatHabitFieldValue(
      field,
      value as Parameters<typeof formatHabitFieldValue>[1],
      m
    );
  };
  const blocks = values.exercise_blocks;
  if (Array.isArray(blocks)) return text(null, blocks);
  const primary = primaryFieldForTracker(tracker);
  const main = (primary && values[primary.key]) ?? primaryValue;
  return [
    text(primary, main),
    ...tracker.inputSchema.flatMap((field) => {
      const value = values[field.key];
      if (field.key === primary?.key || value === null || value === undefined) {
        return [];
      }
      return value === '' ? [] : [`${field.label}: ${text(field, value)}`];
    }),
  ].join(' · ');
}

/** The day an entry counts for, with the time when it was logged that day. */
function entryTime(
  { entryDate, occurredAt }: HabitEntry,
  timeZone: string,
  locale: Locale
): string {
  const day = parseDateKey(entryDate);
  if (!day) return entryDate;
  const text = dayText(entryDate, locale);
  const at = parseTimestamp(occurredAt);
  if (!at) return text;
  const parts = getZonedParts(at, timeZone);
  if (
    parts.year !== day.year ||
    parts.month !== day.month ||
    parts.day !== day.day
  ) {
    return text;
  }
  const two = (value: number) => String(value).padStart(2, '0');
  return `${text}, ${two(parts.hour)}:${two(parts.minute)}`;
}

export function dayText(key: string, locale: Locale): string {
  const day = parseDateKey(key);
  if (!day) return key;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(day.year, day.month - 1, day.day)));
}
