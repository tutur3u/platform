import { type Book, totals } from './habits.ts';

/** Each goal earns once per calendar day. Recalculate from the surviving entries. */
export function rewards(book: Book): number {
  if (book.rewardsOff) return 0;
  let xp = 0;
  for (const habit of book.habits) {
    for (const value of totals(book, habit.id).values()) {
      if (value >= habit.goal) xp += 10;
    }
  }
  return xp;
}
