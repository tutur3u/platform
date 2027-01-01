import { useEffect, useState } from 'react';
import { LayoutAnimation } from 'react-native';
import { useReducedMotion } from '../../../ui';
import type { DayHabit } from './dayModel';

/** How long a finished habit stays where it was, so that undoing is easy. */
export const MOVE_AFTER_MS = 900;

/**
 * The habits that stand among the finished ones. One that is finished moves
 * there a moment later. `of` names the list: another day is in order at once.
 */
export function useSettledDone(
  habits: readonly DayHabit[],
  of: string
): ReadonlySet<string> {
  const reducedMotion = useReducedMotion();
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
      if (!reducedMotion) {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      }
      setKept({ of, key, ids: new Set(key ? key.split(',') : []) });
    }, MOVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [isSettled, key, of, reducedMotion]);
  return now.ids;
}
