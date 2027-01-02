import { resolvePrimaryFieldUnit } from '../../../features/habits/habitTemplates';
import { getMessages, type Locale, type MessageKey } from '../../../l10n';
import {
  type HabitTracker,
  isMinutes,
  primaryFieldForTracker,
} from '../../../logic/habits';

export const MOODS = [1, 2, 3, 4, 5] as const;

const MOOD_WORDS: readonly MessageKey[] = [
  'habitDayMood1',
  'habitDayMood2',
  'habitDayMood3',
  'habitDayMood4',
  'habitDayMood5',
];

export const moodWord = (mood: number, locale: Locale): string =>
  getMessages(locale)[MOOD_WORDS[Math.round(mood) - 1] ?? 'habitDayMoodNone'];

/** 90 minutes as "1 h 30 min". */
export function minutesText(value: number, locale: Locale): string {
  const m = getMessages(locale);
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const hours = Math.floor(value / 60);
  const minutes = value - hours * 60;
  return [
    hours > 0 && `${number.format(hours)} ${m.habitDayHours}`,
    (minutes > 0 || hours === 0) &&
      `${number.format(minutes)} ${m.habitDayMinutes}`,
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * An amount as people say it: "1.5 L" for 1,500 ml and "7 h" for 420 minutes.
 * Any other unit stays as the person wrote it.
 */
export function amountText(
  tracker: HabitTracker,
  value: number,
  locale: Locale
): string {
  const unit = resolvePrimaryFieldUnit(
    tracker.inputSchema,
    tracker.primaryMetricKey,
    tracker.composerConfig.unit
  );
  const number = (amount: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(amount);
  const isTime = primaryFieldForTracker(tracker)?.type === 'duration';
  if (isMinutes(unit) || (isTime && !unit)) return minutesText(value, locale);
  if (unit?.trim().toLowerCase() === 'ml' && value >= 1000) {
    return `${number(value / 1000)} L`;
  }
  return unit ? `${number(value)} ${unit}` : number(value);
}

/** "1.5 / 2 L": a unit that both share is said once. */
export function progressText(
  tracker: HabitTracker,
  value: number,
  goal: number,
  locale: Locale
): string {
  const done = amountText(tracker, value, locale);
  const wanted = amountText(tracker, goal, locale);
  const [number, ...unit] = done.split(' ');
  const shared = unit.join(' ');
  const isShared =
    shared !== '' &&
    !/\d/u.test(shared) &&
    wanted.split(' ').slice(1).join(' ') === shared;
  return `${isShared ? number : done} / ${wanted}`;
}
