import { rewards } from './habit-garden.ts';
import { isArchived, isReached, markOf, planOn, streak } from './habit-plan.ts';
import { type Book, shiftDay, totals } from './habits.ts';

import type { Layout } from './home-layout.ts';
export {
  type Card,
  type Layout,
  cards,
  checkedLayout,
  defaults,
  move,
} from './home-layout.ts';

const isQuick = (id: string) => id === 'water' || id === 'focus';
const has = (layout: Layout, id: string) =>
  layout.some((card) => card.id === id);

/**
 * What Home may show, log and time: Water and Focus as cards of their own, and
 * every habit in the card Habits. An archived or damaged one is left to Habits.
 */
export function onHome(book: Book, id: string, layout: Layout): boolean {
  return (
    ((isQuick(id) && has(layout, id)) || has(layout, 'habits')) &&
    book.habits.some(
      (habit) => habit.id === id && !isArchived(habit) && !habit.damaged
    )
  );
}

/**
 * Home receives only what its cards draw. The card Habits brings the names and
 * today's entries. The other days come only with a card of its own. Plans,
 * breaks and everything older stay in Habits.
 */
export function forHome(book: Book, day: string, layout: Layout): Book {
  const shown = book.habits.filter((habit) => !isArchived(habit));
  const mine = shown.filter(({ id }) => onHome(book, id, layout));
  const week = Array.from({ length: 7 }, (_, index) =>
    shiftDay(day, index - 6)
  );
  const isOwn = (id: string) => isQuick(id) && has(layout, id);
  const daysOf = (id: string) => (isOwn(id) ? week : [day]);
  const cards = mine.filter(({ id }) => isOwn(id));
  return {
    layout,
    habits: mine.map((habit) => ({
      id: habit.id,
      ...(has(layout, 'habits') && habit.name && { name: habit.name }),
      kind: habit.kind,
      step: habit.step,
      goal: planOn(habit, day).goal,
    })),
    entries: book.entries.filter(
      (entry) =>
        daysOf(entry.habit).includes(entry.day) &&
        onHome(book, entry.habit, layout)
    ),
    marks: Object.fromEntries(
      mine.map((habit) => {
        const days = totals(book, habit.id);
        return [
          habit.id,
          Object.fromEntries(
            daysOf(habit.id).map((date) => [
              date,
              markOf(habit, date, days.get(date)),
            ])
          ),
        ];
      })
    ),
    started: onHome(book, 'focus', layout) ? book.started : null,
    rewardsOff: !!book.rewardsOff,
    xp: rewards(book),
    streaks: Object.fromEntries(
      cards.map((habit) => [
        habit.id,
        streak(habit, totals(book, habit.id), day),
      ])
    ),
    completed: shown.filter((habit) =>
      isReached(habit, day, totals(book, habit.id).get(day) ?? 0)
    ).length,
  };
}
