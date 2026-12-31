import { isReached, weeklyGoal, weeks } from './habit-plan.ts';
import { type Book, type Habit, totals } from './habits.ts';

export const DAY_POINTS = 10;
export const WEEK_POINTS = 20;

/** What a habit earned: once for each day and once for each week, whatever was logged how often. */
export function pointsOf(book: Book, habit: Habit): number {
  const days = totals(book, habit.id);
  let points = 0;
  for (const [day, value] of days)
    if (isReached(habit, day, value)) points += DAY_POINTS;
  for (const [monday, count] of weeks(habit, days))
    if (count >= weeklyGoal(habit, monday)) points += WEEK_POINTS;
  return points;
}

/** Points are never stored. They are counted from the entries that are there. */
export function rewards(book: Book): number {
  if (book.rewardsOff) return 0;
  return book.habits.reduce((sum, habit) => sum + pointsOf(book, habit), 0);
}

/** The points at which a level begins: 0, 50, 150, 300, 500 and so on. */
export const startOf = (level: number) => 25 * level * (level - 1);

export function levelOf(points: number): number {
  let level = 1;
  while (startOf(level + 1) <= points) level++;
  return level;
}

/** What joins the garden, and from which level on. */
export const unlocks = [
  { level: 2, id: 'butterflies' },
  { level: 3, id: 'tree' },
  { level: 4, id: 'path' },
  { level: 5, id: 'pond' },
  { level: 7, id: 'bird' },
  { level: 9, id: 'bench' },
  { level: 12, id: 'lanterns' },
] as const;
export type Unlock = (typeof unlocks)[number]['id'];

/** How far a plant has grown, from a seed to full bloom, by its reached days. */
export const growth = [0, 1, 3, 7, 14, 30] as const;
export const stageOf = (days: number) =>
  growth.findLastIndex((needed) => days >= needed);
