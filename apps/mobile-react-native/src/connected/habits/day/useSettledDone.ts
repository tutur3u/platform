import { useEffect, useState } from 'react';
import type { DayHabit } from './dayModel';

/** How long a finished habit stays where it was, so that undoing is easy. */
export const MOVE_AFTER_MS = 900;

/**
 * The habits that stand among the finished ones. One that is finished moves
 * there a moment later. `of` names the list: another day is in order at once.
 * The move has no LayoutAnimation: the app can crash when one removes a row.
 */
export function useSettledDone(
  habits: readonly DayHabit[],
  of: string
): ReadonlySet<string> {
  const done = habits.filter(({ reached }) => reached).map(({ id }) => id);
  const key = done.join();
  const [kept, setKept] = useState({ of, key, ids: new Set(done) });
  const isOther = kept.of !== of;
  const now = isOther ? { of, key, ids: new Set(done) } : kept;
  if (isOther) setKept(now);
  const isSettled = now.key === key;
  useEffect(() => {
    if (isSettled) return;
    const timer = setTimeout(() => {
      setKept({ of, key, ids: new Set(key ? key.split(',') : []) });
    }, MOVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [isSettled, key, of]);
  return now.ids;
}
