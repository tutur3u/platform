import { rewards } from './habit-garden.ts';
import { type Book, shiftDay, streak, totals } from './habits.ts';

import { defaults, readLayout } from './home-layout.ts';
export {
  type Card,
  type Layout,
  cards,
  checkedLayout,
  defaults,
  move,
} from './home-layout.ts';

/** Home receives only the two quick logs. Custom names and private records stay in Habits. */
export function forHome(book: Book, day: string): Book {
  const habits = book.habits.filter(
    ({ id }) => id === 'water' || id === 'focus'
  );
  const from = shiftDay(day, -6);
  return {
    layout: book.layout ? readLayout(book.layout) : defaults(),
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
