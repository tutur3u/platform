import { rewards } from './habit-garden.ts';
import { type Book, shiftDay, streak, totals } from './habits.ts';

export const cards = [
  'calendar',
  'tasks',
  'recent',
  'habits',
  'water',
  'focus',
  'garden',
] as const;
export type Card = (typeof cards)[number];
export type Layout = { id: Card; wide: boolean }[];
export const defaults = (): Layout =>
  cards.slice(0, 4).map((id) => ({
    id,
    wide: id === 'recent' || id === 'habits',
  }));

export function checkedLayout(value: unknown): Layout {
  if (!Array.isArray(value) || value.length > cards.length)
    throw new Error('Invalid layout');
  const seen = new Set<Card>();
  return value.map((item) => {
    if (
      !item ||
      !cards.includes(item.id) ||
      seen.has(item.id) ||
      typeof item.wide !== 'boolean'
    )
      throw new Error('Invalid card');
    seen.add(item.id);
    return { id: item.id, wide: item.wide };
  });
}

export function move(layout: Layout, index: number, by: -1 | 1): Layout {
  const card = layout[index];
  if (!card || !layout[index + by]) return layout;
  const next = [...layout];
  next.splice(index, 1);
  next.splice(index + by, 0, card);
  return next;
}

/** Home receives only the two quick logs. Custom names and private records stay in Habits. */
export function forHome(book: Book, day: string): Book {
  const habits = book.habits.filter(
    ({ id }) => id === 'water' || id === 'focus'
  );
  const from = shiftDay(day, -6);
  return {
    layout: book.layout ?? defaults(),
    habits,
    entries: book.entries.filter(
      (entry) =>
        entry.day >= from &&
        entry.day <= day &&
        (entry.habit === 'water' || entry.habit === 'focus')
    ),
    started: book.started,
    rewardsOff: !!book.rewardsOff,
    xp: rewards(book),
    streaks: Object.fromEntries(
      habits.map((habit) => [
        habit.id,
        streak(totals(book, habit.id), habit.goal, day),
      ])
    ),
    completed: book.habits.filter(
      (habit) => (totals(book, habit.id).get(day) ?? 0) >= habit.goal
    ).length,
  };
}
