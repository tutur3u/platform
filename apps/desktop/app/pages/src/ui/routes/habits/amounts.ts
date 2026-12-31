import type { DayMark } from '../../../../../src/shared/habit-plan';
import type { Habit, Preset } from '../../../../../src/shared/habits';
import { en, vi } from './words';

export const moods = ['mood1', 'mood2', 'mood3', 'mood4', 'mood5'] as const;

export function wordsFor(language: string) {
  return language === 'vi' ? vi : en;
}

export function nameOf(habit: Habit, language: string) {
  const t = wordsFor(language);
  return habit.name ?? t[habit.id as Preset] ?? t.habit;
}

/** An amount as people say it: 7 h instead of 420 min, 1.5 L instead of 1,500 ml. */
export function amount(habit: Pick<Habit, 'id' | 'kind'>, value: number, language: string) {
  const t = wordsFor(language);
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 3 });
  if (habit.kind === 'time') {
    const hours = Math.floor(value / 60);
    const minutes = value % 60;
    return [hours && `${number.format(hours)} ${t.hours}`, (minutes || !hours) && `${minutes} ${t.minutes}`]
      .filter(Boolean)
      .join(' ');
  }
  if (habit.kind === 'rating') return value ? t[moods[value - 1] ?? 'mood3'] : t.noMood;
  if (habit.kind === 'check') return value ? t.done : t.none;
  if (habit.id === 'water')
    return value < 1000 ? `${number.format(value)} ml` : `${number.format(value / 1000)} L`;
  return number.format(value);
}

/** Where a day stands, such as "1 L / 2 L". Past the goal only the total says something. */
export function standing(habit: Habit, value: number, language: string) {
  return habit.damaged ||
    habit.kind === 'rating' ||
    habit.kind === 'check' ||
    value > habit.goal
    ? amount(habit, value, language)
    : `${amount(habit, value, language)} / ${amount(habit, habit.goal, language)}`;
}

/** A day in words, with what its mark shows. Doing it or not says that already for a check. */
export function dayText(
  habit: Habit,
  value: number | undefined,
  mark: DayMark,
  language: string,
) {
  const t = wordsFor(language);
  if (value === undefined) return mark === 'off' ? t.dayOff : t.nothing;
  const said = amount(habit, value, language);
  if (habit.damaged || habit.kind === 'check' || habit.kind === 'rating') return said;
  return `${said}, ${mark === 'reached' ? t.goalReached : t.goalOpen}`;
}

/** The weekdays from Monday, each with the number that a plan stores. */
export function weekdays(language: string) {
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(2026, 5, 1 + index);
    return {
      value: date.getDay(),
      label: date.toLocaleDateString(language, { weekday: 'short' }),
      name: date.toLocaleDateString(language, { weekday: 'long' }),
    };
  });
}

/** The name to keep. The usual one is not kept, so that it follows the language of the app. */
export function nameToKeep(habit: Habit, typed: string) {
  const name = typed.trim();
  return [en, vi].some((words) => words[habit.id as Preset] === name) ? undefined : name;
}
